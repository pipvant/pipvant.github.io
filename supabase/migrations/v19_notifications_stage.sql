-- v19: stage notifications expiry (preview/notifications-stage)
-- Founder order 2026-12-01: every notification has a duration; the
-- bottom stage carousel only shows unexpired broadcasts.
-- The notifications table (created outside the repo migrations) has no
-- expiry column yet, so add it. The app's stage fetch selects expires_at
-- and falls back to the same query without it, so the app keeps working
-- if this runs after the merge — but run it BEFORE merging so the
-- founder's control form can set a duration on new broadcasts.
-- Atlas-created notifications use a 7-day duration by default.
--
-- Idempotent: safe to run twice (ADD COLUMN IF NOT EXISTS).

alter table public.notifications
  add column if not exists expires_at timestamptz;
