-- v18: Christmas gift claim ledger (preview/christmas-2026)
-- Founder order 2026-12-01: 25 real gifts, one per day Dec 1-25.
-- A claim must be recorded SERVER-SIDE so a gift can never be
-- claimed twice (clearing localStorage / switching device must not
-- re-grant it). The app's pv_hpo_<key>_<n> localStorage flag is only
-- a local mirror/cache, never the source of truth.
--
-- Table: gift_claims — one row per (user, holiday, day).
--   user_id      uuid, the claiming user (auth.uid())
--   holiday_key  text, e.g. 'christmas-2026' (HOLS key in the app)
--   day          int, 1..25 (Dec date)
--   gift         text, what was granted, e.g. 'code:XMAS10', 'pts',
--                'daypass:3d', 'trial'
--   claimed_at   timestamptz, default now()
-- UNIQUE(user_id, holiday_key, day) makes the second insert fail
-- with 409 — the app treats 409 as "already claimed" and shows the
-- gift again without re-applying it.
--
-- RLS: owner-only (same pattern as broker_connections). No anon
-- access, no public read. The app inserts with the user's JWT.
--
-- Idempotent: safe to run twice (IF NOT EXISTS / ON CONFLICT).
-- Run in the Supabase SQL editor BEFORE merging preview/christmas-2026,
-- together with creating promo codes XMAS10/XMAS25/XMAS50/XMAS100.
-- Until this runs, claiming shows "Could not save your gift" and no
-- gift is applied (by design — a failed ledger write never burns
-- a claim and never grants a reward).

create table if not exists public.gift_claims (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  holiday_key text not null,
  day int not null check (day >= 1 and day <= 31),
  gift text not null,
  claimed_at timestamptz not null default now(),
  unique (user_id, holiday_key, day)
);

alter table public.gift_claims enable row level security;

drop policy if exists "users read own gift claims" on public.gift_claims;
create policy "users read own gift claims" on public.gift_claims
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "users insert own gift claims" on public.gift_claims;
create policy "users insert own gift claims" on public.gift_claims
  for insert to authenticated with check (auth.uid() = user_id);

-- No update/delete policy: claims are permanent (a claimed gift
-- is never un-claimed from the app).
