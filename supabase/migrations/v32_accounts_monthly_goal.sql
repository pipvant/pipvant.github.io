-- v32: monthly goal is a user-set per-account setting (founder order 2026-12-10).
-- The app already lets the user set/edit mg in the account form and keeps it
-- locally; this column makes it persist on the server so it syncs across
-- devices and survives local-data loss. Null = no custom goal, the account
-- profit target is used instead (see curGoal()).
alter table public.accounts
  add column if not exists monthly_goal numeric;

comment on column public.accounts.monthly_goal is
  'User-set monthly profit goal in $ for this account. Null = follow the account profit target.';
