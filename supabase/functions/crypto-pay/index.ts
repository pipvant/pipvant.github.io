// crypto-pay: NOWPayments checkout for PIPVANT plans.
// POST /create         (user JWT)  -> order + NOWPayments hosted invoice, returns invoice_url
// POST /create-payment (user JWT)  -> order + direct NOWPayments payment (pay on our page),
//                                     returns pay_address / pay_amount / pay_currency
// POST /ipn            (no JWT)    -> NOWPayments callback; HMAC-SHA512 verified;
//                                     on finished/confirmed: mark paid + grant the plan (idempotent)
// GET  /status?order_id=.. (user JWT) -> own order status for the waiting screen
// Secrets: NOWPAYMENTS_API_KEY, NOWPAYMENTS_IPN_SECRET (Supabase function secrets).
import { createClient } from "jsr:@supabase/supabase-js@2";

const PRICES: Record<string, Record<string, number>> = {
  pro: { monthly: 9, yearly: 90 },
  elite: { monthly: 19, yearly: 190 },
};
const DAYS: Record<string, number> = { monthly: 30, yearly: 365 };
const NP_API = "https://api.nowpayments.io/v1";
const PAY_COINS = ["usdtbsc", "usdttrc20", "btc", "ltc", "eth", "sol"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

async function hmacSha512Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-512" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// NOWPayments signs the JSON body re-serialized with keys sorted alphabetically (recursive).
function sortObject(o: unknown): unknown {
  if (Array.isArray(o)) return o.map(sortObject);
  if (o && typeof o === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o as Record<string, unknown>).sort()) {
      out[k] = sortObject((o as Record<string, unknown>)[k]);
    }
    return out;
  }
  return o;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const npKey = Deno.env.get("NOWPAYMENTS_API_KEY") || "";
  const npSecret = Deno.env.get("NOWPAYMENTS_IPN_SECRET") || "";
  const sb = createClient(url, service);
  const path = new URL(req.url).pathname;

  // ---------- IPN callback ----------
  if (path.endsWith("/ipn")) {
    if (req.method !== "POST") return json({ ok: false }, 405);
    if (!npSecret) return json({ ok: false, error: "not_configured" }, 503);
    const body = await req.json().catch(() => null);
    if (!body) return json({ ok: false, error: "bad_body" }, 400);
    const sig = req.headers.get("x-nowpayments-sig") || "";
    const expected = await hmacSha512Hex(npSecret, JSON.stringify(sortObject(body)));
    if (sig !== expected) return json({ ok: false, error: "bad_signature" }, 401);

    const orderId = String(body.order_id || "");
    const status = String(body.payment_status || "");
    const { data: order } = await sb.from("crypto_orders")
      .select("*").eq("id", orderId).maybeSingle();
    if (!order) return json({ ok: true, note: "unknown_order" });

    await sb.from("crypto_orders").update({
      np_payment_id: body.payment_id ? String(body.payment_id) : order.np_payment_id,
      pay_currency: body.pay_currency || order.pay_currency,
      status: order.status === "paid" ? "paid" : status,
    }).eq("id", orderId);

    if ((status === "finished" || status === "confirmed") && order.status !== "paid") {
      await sb.from("crypto_orders").update({
        status: "paid", paid_at: new Date().toISOString(),
      }).eq("id", orderId);
      await sb.from("grants").insert({
        user_id: order.user_id,
        plan: order.plan,
        days: DAYS[order.billing] || 30,
        status: "active",
        reason: "crypto",
        expires_at: new Date(Date.now() + (DAYS[order.billing] || 30) * 864e5).toISOString(),
      });
      await sb.from("audit_log").insert({
        actor_id: order.user_id, action: "crypto_paid",
        target_type: "crypto_orders", target_id: orderId,
        details: { plan: order.plan, billing: order.billing, price_usd: order.price_usd },
      });
    }
    return json({ ok: true });
  }

  // ---------- Authenticated routes ----------
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || token === anon) return json({ ok: false, error: "not_signed_in" }, 401);
  const userRes = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anon, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return json({ ok: false, error: "bad_token" }, 401);
  const user = await userRes.json();
  const uid: string = user.id;

  if (path.endsWith("/status")) {
    const orderId = new URL(req.url).searchParams.get("order_id") || "";
    const { data: order } = await sb.from("crypto_orders")
      .select("id,plan,billing,price_usd,status,created_at,paid_at,pay_currency,pay_amount,pay_address")
      .eq("id", orderId).eq("user_id", uid).maybeSingle();
    if (!order) return json({ ok: false, error: "not_found" }, 404);
    return json({ ok: true, order });
  }

  if (path.endsWith("/create")) {
    if (req.method !== "POST") return json({ ok: false }, 405);
    if (!npKey) return json({ ok: false, error: "not_configured" }, 503);
    const body = await req.json().catch(() => ({}));
    const plan = String(body.plan || "");
    const billing = body.billing === "yearly" ? "yearly" : "monthly";
    const price = PRICES[plan]?.[billing];
    if (!price) return json({ ok: false, error: "bad_plan" }, 400);

    const { data: order, error: oerr } = await sb.from("crypto_orders").insert({
      user_id: uid, plan, billing, price_usd: price, status: "pending",
    }).select("id").single();
    if (oerr || !order) return json({ ok: false, error: "order_failed" }, 500);

    const ipnUrl = `${url}/functions/v1/crypto-pay/ipn`;
    const invRes = await fetch(`${NP_API}/invoice`, {
      method: "POST",
      headers: { "x-api-key": npKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        price_amount: price,
        price_currency: "usd",
        order_id: order.id,
        order_description: `PIPVANT ${plan} ${billing}`,
        ipn_callback_url: ipnUrl,
        success_url: "https://pipvant.vercel.app/?paid=1",
        cancel_url: "https://pipvant.vercel.app/?paid=0",
      }),
    });
    const inv = await invRes.json().catch(() => ({}));
    if (!invRes.ok || !inv.invoice_url) {
      await sb.from("crypto_orders").update({ status: "failed" }).eq("id", order.id);
      return json({ ok: false, error: "invoice_failed", np_status: invRes.status, np_body: JSON.stringify(inv).slice(0, 300) }, 502);
    }
    await sb.from("crypto_orders").update({ np_invoice_id: String(inv.id || "") }).eq("id", order.id);
    return json({ ok: true, order_id: order.id, invoice_url: inv.invoice_url });
  }

  if (path.endsWith("/create-payment")) {
    if (req.method !== "POST") return json({ ok: false }, 405);
    if (!npKey) return json({ ok: false, error: "not_configured" }, 503);
    const body = await req.json().catch(() => ({}));
    const plan = String(body.plan || "");
    const billing = body.billing === "yearly" ? "yearly" : "monthly";
    const price = PRICES[plan]?.[billing];
    if (!price) return json({ ok: false, error: "bad_plan" }, 400);
    const payCurrency = String(body.pay_currency || "").toLowerCase();
    if (!PAY_COINS.includes(payCurrency)) return json({ ok: false, error: "bad_currency" }, 400);

    const { data: order, error: oerr } = await sb.from("crypto_orders").insert({
      user_id: uid, plan, billing, price_usd: price, status: "pending", pay_currency: payCurrency,
    }).select("id").single();
    if (oerr || !order) return json({ ok: false, error: "order_failed" }, 500);

    const ipnUrl = `${url}/functions/v1/crypto-pay/ipn`;
    const payRes = await fetch(`${NP_API}/payment`, {
      method: "POST",
      headers: { "x-api-key": npKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        price_amount: price,
        price_currency: "usd",
        pay_currency: payCurrency,
        order_id: order.id,
        order_description: `PIPVANT ${plan} ${billing}`,
        ipn_callback_url: ipnUrl,
      }),
    });
    const pay = await payRes.json().catch(() => ({}));
    if (!payRes.ok || !pay.pay_address) {
      await sb.from("crypto_orders").update({ status: "failed" }).eq("id", order.id);
      return json({ ok: false, error: "payment_failed", np_status: payRes.status, np_body: JSON.stringify(pay).slice(0, 300) }, 502);
    }
    await sb.from("crypto_orders").update({
      np_payment_id: String(pay.payment_id || ""),
      pay_amount: pay.pay_amount ?? null,
      pay_address: String(pay.pay_address || ""),
    }).eq("id", order.id);
    return json({
      ok: true, order_id: order.id,
      pay_address: pay.pay_address, pay_amount: pay.pay_amount,
      pay_currency: payCurrency, payment_id: pay.payment_id,
    });
  }

  return json({ ok: false, error: "not_found" }, 404);
});
