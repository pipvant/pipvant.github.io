-- v22 (F2d): prevent duplicate accounts per user.
-- Same (user_id, name, size) can exist only once. Verified 2026-12-05:
-- 5 account rows, zero duplicates, so the constraint applies cleanly.
-- Client handles the 409 by linking to the existing account row.

alter table public.accounts
  add constraint accounts_user_name_size_unique unique (user_id, name, size);
