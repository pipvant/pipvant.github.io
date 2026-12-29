// delete-account: full self-service account deletion.
// Caller must send their own user JWT (Authorization: Bearer <access_token>).
// Deletes every row the user owns, their storage files, then the auth user.
// Founder accounts are blocked. audit_log rows are kept (company record).
import { createClient } from "jsr:@supabase/supabase-js@2";

const FOUNDER_UIDS = [
  "ed6c93e6-209e-4e6d-b40a-c2965a4d18b2",
  "38b5a8b3-47dd-490d-9cba-8bd7b0e31000",
];

const TABLES = [
  "trades", "accounts", "broker_connections", "certificates", "coach_usage", "coach_messages", "coach_profile", "coach_weekly",
  "control_team", "discipline_checkins", "discoverable_profiles",
  "firm_likes", "firm_ratings", "gift_claims", "grants", "messages",
  "notifications", "promo_redemptions", "public_feed", "public_profiles",
  "trials", "user_experiences", "user_settings",
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ ok: false, error: "method" }, 405);
  const url = Deno.env.get("SUPABASE_URL")!;
  const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token || token === anon) return json({ ok: false, error: "not_signed_in" }, 401);

  // Identify the caller from their own token.
  const userRes = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: anon, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return json({ ok: false, error: "bad_token" }, 401);
  const user = await userRes.json();
  const uid: string = user.id;
  if (!uid) return json({ ok: false, error: "bad_token" }, 401);
  if (FOUNDER_UIDS.includes(uid)) return json({ ok: false, error: "founder_blocked" }, 403);

  const sb = createClient(url, service);
  const failed: string[] = [];

  for (const t of TABLES) {
    const { error } = await sb.from(t).delete().eq("user_id", uid);
    if (error) failed.push(t);
  }
  // follows has two user columns
  const f1 = await sb.from("follows").delete().eq("follower_id", uid);
  if (f1.error) failed.push("follows:follower");
  const f2 = await sb.from("follows").delete().eq("following_id", uid);
  if (f2.error) failed.push("follows:following");
  // profile last (other rows may reference it)
  const pf = await sb.from("profiles").delete().eq("user_id", uid);
  if (pf.error) failed.push("profiles");

  // Storage: remove everything under <uid>/ in both buckets.
  for (const bucket of ["avatars", "trade-images"]) {
    const { data: folders } = await sb.storage.from(bucket).list(uid, { limit: 1000 });
    if (folders && folders.length) {
      const paths: string[] = [];
      for (const f of folders) {
        if (f.id) {
          paths.push(`${uid}/${f.name}`);
        } else {
          const { data: inner } = await sb.storage.from(bucket).list(`${uid}/${f.name}`, { limit: 1000 });
          for (const g of inner || []) paths.push(`${uid}/${f.name}/${g.name}`);
        }
      }
      if (paths.length) {
        const { error } = await sb.storage.from(bucket).remove(paths);
        if (error) failed.push(`storage:${bucket}`);
      }
    }
  }

  // Finally delete the auth user itself.
  const delRes = await fetch(`${url}/auth/v1/admin/users/${uid}`, {
    method: "DELETE",
    headers: { apikey: service, Authorization: `Bearer ${service}` },
  });
  if (!delRes.ok) failed.push("auth_user");

  if (failed.length) return json({ ok: false, error: "partial", failed }, 500);
  return json({ ok: true });
});
