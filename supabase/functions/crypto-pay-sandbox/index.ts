// crypto-pay: NOWPayments checkout for PIPVANT plans.
// POST /create         (user JWT)  -> order + NOWPayments hosted invoice, returns invoice_url
// POST /create-payment (user JWT)  -> order + direct NOWPayments payment (pay on our page),
//                                     returns pay_address / pay_amount / pay_currency
// Promo codes: both create routes accept {promo_code, price_usd}. The code is
// re-validated server-side via rpc/validate_promo_code and the NOWPayments
// amount comes from the validated discounted price — never from the client
// alone, and never silently at full price for a discounted display.
// POST /ipn            (no JWT)    -> NOWPayments callback; HMAC-SHA512 verified;
//                                     on finished/confirmed: mark paid + grant the plan (idempotent)
//                                     + send a Brevo receipt email (best-effort)
// GET  /status?order_id=.. (user JWT) -> own order status for the waiting screen
// Rate limit: max 5 new orders per user per hour (both create routes).
// Secrets: NOWPAYMENTS_API_KEY, NOWPAYMENTS_IPN_SECRET, BREVO_API_KEY (Supabase function secrets).
import { createClient } from "jsr:@supabase/supabase-js@2";

const PRICES: Record<string, Record<string, number>> = {
  pro: { monthly: 9, yearly: 90 },
  elite: { monthly: 19, yearly: 190 },
};
const DAYS: Record<string, number> = { monthly: 30, yearly: 365 };
const NP_API = "https://api-sandbox.nowpayments.io/v1";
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

// ---------- Receipt email (Brevo) ----------
// Sent once, right after the plan grant in the IPN handler. Any failure is
// swallowed: a receipt problem must never break payment processing.
async function sendReceiptEmail(
  supaUrl: string, serviceKey: string, brevoKey: string,
  userId: string, order: Record<string, unknown>, expiresAt: string,
): Promise<void> {
  if (!brevoKey) return;
  try {
    const uRes = await fetch(`${supaUrl}/auth/v1/admin/users/${userId}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    });
    if (!uRes.ok) return;
    const u = await uRes.json();
    const email = String(u.email || "");
    if (!email) return;
    const name = String(u.user_metadata?.name || u.user_metadata?.display_name || "Trader");
    const planName = order.plan === "elite" ? "Elite" : "Pro";
    const billingName = order.billing === "yearly" ? "Yearly" : "Monthly";
    const paidDate = new Date().toISOString().slice(0, 10);
    const expDate = expiresAt.slice(0, 10);
    const cryptoLine = order.pay_amount && order.pay_currency
      ? `<p style="margin:0 0 6px;color:#9FB3C8;font-size:14px">Paid: ${order.pay_amount} ${String(order.pay_currency).toUpperCase()}</p>` : "";
    const html = `<!DOCTYPE html><html><body style="margin:0;background:#0A1628;font-family:Arial,Helvetica,sans-serif">
<div style="max-width:480px;margin:0 auto;padding:28px 20px">
<p style="margin:0 0 4px;color:#7DD3FC;font-size:12px;letter-spacing:2px">PIPVANT</p>
<h1 style="margin:0 0 14px;color:#FFFFFF;font-size:22px">Payment confirmed</h1>
<p style="margin:0 0 14px;color:#D7E3F0;font-size:15px;line-height:1.5">Hi ${name}, your ${planName} plan is now active. Thank you for supporting PIPVANT.</p>
<div style="background:#101F38;border:1px solid #1E3355;border-radius:12px;padding:16px;margin:0 0 16px">
<p style="margin:0 0 6px;color:#9FB3C8;font-size:14px">Plan: <span style="color:#FFFFFF">${planName} (${billingName})</span></p>
<p style="margin:0 0 6px;color:#9FB3C8;font-size:14px">Price: <span style="color:#FFFFFF">$${order.price_usd}</span></p>
${cryptoLine}
<p style="margin:0 0 6px;color:#9FB3C8;font-size:14px">Activated: <span style="color:#FFFFFF">${paidDate}</span></p>
<p style="margin:0 0 6px;color:#9FB3C8;font-size:14px">Active until: <span style="color:#FFFFFF">${expDate}</span></p>
<p style="margin:0;color:#9FB3C8;font-size:14px">Order: <span style="color:#FFFFFF">${String(order.id).slice(0, 8)}</span></p>
</div>
<a href="https://pipvant.vercel.app" style="display:inline-block;background:#7DD3FC;color:#0A1628;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:10px;font-size:15px">Open PIPVANT</a>
<p style="margin:18px 0 0;color:#5F789E;font-size:12px;line-height:1.5">Questions about this payment? Reply to this email or contact pipvant.app@gmail.com. PIPVANT is a journaling and planning tool, not financial advice.</p>
</div></body></html>`;
    await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": brevoKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        sender: { name: "PIPVANT", email: "pipvant.app@gmail.com" },
        to: [{ email }],
        subject: `Payment confirmed — PIPVANT ${planName} is active`,
        htmlContent: html,
      }),
    });
  } catch { /* receipt is best-effort */ }
}

// ---------- Rate limit ----------
// Max 5 new orders per user per hour across both create routes.
async function rateLimited(sb: ReturnType<typeof createClient>, uid: string): Promise<boolean> {
  const since = new Date(Date.now() - 3600e3).toISOString();
  const { count } = await sb.from("crypto_orders")
    .select("id", { count: "exact", head: true })
    .eq("user_id", uid).gte("created_at", since);
  return (count || 0) >= 5;
}

// ---------- Promo codes ----------
// Both create routes accept {promo_code, price_usd} from the client. The code
// is re-validated here via rpc/validate_promo_code (same RPC the gift codes
// use client-side: args p_code + p_billing + p_user_id, returns rows {kind, value,
// expires_at}). The NOWPayments amount always comes from the server-computed
// discounted price; the client-sent price_usd is only a cross-check — if it
// disagrees with the server price the order is rejected, never silently
// charged at full price for a discounted display.
async function priceWithPromo(
  sb: ReturnType<typeof createClient>,
  body: Record<string, unknown>,
  plan: string, billing: string, basePrice: number, uid: string,
): Promise<{ price: number; promoCode: string | null } | { error: string }> {
  const rawPromo = String(body.promo_code || "").trim().toUpperCase();
  let price = basePrice;
  let promoCode: string | null = null;
  if (rawPromo) {
    const { data, error } = await sb.rpc("validate_promo_code", {
      p_code: rawPromo, p_billing: billing, p_user_id: uid,
    });
    if (error) return { error: "bad_promo" };
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
    if (!row) return { error: "bad_promo" };
    if (row.expires_at) {
      const exp = new Date(String(row.expires_at) + "T23:59:59").getTime();
      if (Number.isFinite(exp) && Date.now() > exp) return { error: "bad_promo" };
    }
    const value = Number(row.value);
    if (!Number.isFinite(value) || value < 0) return { error: "bad_promo" };
    price = String(row.kind) === "fix"
      ? Math.max(0, basePrice - value)
      : Math.max(0, Math.round(basePrice * (100 - value)) / 100);
    promoCode = rawPromo;
    if (price <= 0) return { error: "promo_zero" };
  }
  const clientPrice = body.price_usd == null ? null : Number(body.price_usd);
  if (clientPrice != null && (!Number.isFinite(clientPrice) || Math.abs(clientPrice - price) > 0.001)) {
    return { error: "promo_mismatch" };
  }
  return { price, promoCode };
}

// Marks an order paid, grants the plan, audits, and emails the receipt.
// Used by the IPN handler (and only there in production).
async function applyPaid(
  sb: ReturnType<typeof createClient>, supaUrl: string, serviceKey: string,
  order: Record<string, unknown>,
): Promise<void> {
  const billing = String(order.billing || "monthly");
  const expiresAt = new Date(Date.now() + (DAYS[billing] || 30) * 864e5).toISOString();
  await sb.from("crypto_orders").update({
    status: "paid", paid_at: new Date().toISOString(),
  }).eq("id", order.id);
  await sb.from("grants").insert({
    user_id: order.user_id,
    plan: order.plan,
    days: DAYS[billing] || 30,
    status: "active",
    reason: "crypto",
    expires_at: expiresAt,
  });
  await sb.from("audit_log").insert({
    actor_id: order.user_id, action: "crypto_paid",
    target_type: "crypto_orders", target_id: order.id,
    details: { plan: order.plan, billing: order.billing, price_usd: order.price_usd },
  });
  await sendReceiptEmail(supaUrl, serviceKey, Deno.env.get("BREVO_API_KEY") || "", String(order.user_id), order, expiresAt);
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
      await applyPaid(sb, url, service, order);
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
    const basePrice = PRICES[plan]?.[billing];
    if (!basePrice) return json({ ok: false, error: "bad_plan" }, 400);
    // Promo: re-validate server-side and price from the validated discount.
    const priced = await priceWithPromo(sb, body, plan, billing, basePrice, uid);
    if ("error" in priced) return json({ ok: false, error: priced.error }, 400);
    const { price, promoCode } = priced;
    if (await rateLimited(sb, uid)) return json({ ok: false, error: "rate_limited" }, 429);

    const orderRow: Record<string, unknown> = {
      user_id: uid, plan, billing, price_usd: price, status: "pending",
    };
    if (promoCode) orderRow.promo_code = promoCode;
    const { data: order, error: oerr } = await sb.from("crypto_orders").insert(orderRow).select("id").single();
    if (oerr || !order) return json({ ok: false, error: "order_failed" }, 500);

    const ipnUrl = `${url}/functions/v1/crypto-pay-sandbox/ipn`;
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
    const basePrice = PRICES[plan]?.[billing];
    if (!basePrice) return json({ ok: false, error: "bad_plan" }, 400);
    // Promo: re-validate server-side and price from the validated discount.
    const priced = await priceWithPromo(sb, body, plan, billing, basePrice, uid);
    if ("error" in priced) return json({ ok: false, error: priced.error }, 400);
    const { price, promoCode } = priced;
    const payCurrency = String(body.pay_currency || "").toLowerCase();
    if (!PAY_COINS.includes(payCurrency)) return json({ ok: false, error: "bad_currency" }, 400);
    if (await rateLimited(sb, uid)) return json({ ok: false, error: "rate_limited" }, 429);

    const orderRow: Record<string, unknown> = {
      user_id: uid, plan, billing, price_usd: price, status: "pending", pay_currency: payCurrency,
    };
    if (promoCode) orderRow.promo_code = promoCode;
    const { data: order, error: oerr } = await sb.from("crypto_orders").insert(orderRow).select("id").single();
    if (oerr || !order) return json({ ok: false, error: "order_failed" }, 500);

    const ipnUrl = `${url}/functions/v1/crypto-pay-sandbox/ipn`;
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
