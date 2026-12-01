-- v17: Log-trade form (LF) + trade detail columns (preview/christmas-2026)
-- Founder order 2026-12-01: the full Log-trade form from the Christmas
-- design file, wired to Supabase (not localStorage).
--
-- Columns verified against the live table via REST probes 2026-12-01
-- (anon SELECT): the 17 columns in the "exists" list below returned
-- 200; every column added here returned 400 "column does not exist".
-- Existing (do NOT touch): id, user_id, symbol, direction, pnl, notes,
-- setup, tag, r_multiple, session, emotion, opened_at, entry_price,
-- position_size, account_id, external_id, source, exit_price, stop_price.
--
-- Mapping notes:
--   * tag stays STYLE (Scalp/Day/Swing). LF "Strategy" (ICT/Breakout/
--     Price action) is a NEW axis -> strategy column. Never reuse tag.
--   * tags[] is a NEW array column; tag (singular) is NOT for tags.
--   * market is stored (manual override); reads prefer the stored
--     value and fall back to mkOf(symbol).
--   * images holds Supabase Storage paths in the trade-images bucket,
--     e.g. '<user_id>/<trade_db_id>/<n>.jpg'. The bucket + its
--     policies must be created in the Supabase dashboard (see the
--     coordinator report) before screenshots sync.
--   * outcome is stored even though it is derivable from pnl sign,
--     so a BE trade (pnl 0) keeps its explicit outcome.
--
-- Idempotent: safe to run twice (ADD COLUMN IF NOT EXISTS).
-- Run in the Supabase SQL editor BEFORE merging preview/christmas-2026:
-- until this runs, the app's trades SELECT (extended with these
-- columns) returns 400 and synced trades stop refreshing.

alter table public.trades
  add column if not exists risk_pct numeric,
  add column if not exists risk_usd numeric,
  add column if not exists planned_rr numeric,
  add column if not exists outcome text,
  add column if not exists grade text,
  add column if not exists execution text,
  add column if not exists htf_bias text,
  add column if not exists daily_ctx text,
  add column if not exists dol text,
  add column if not exists strategy text,
  add column if not exists concepts text[],
  add column if not exists news_impact text,
  add column if not exists tags text[],
  add column if not exists market text,
  add column if not exists images text[];
