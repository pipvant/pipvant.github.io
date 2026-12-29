-- v33: AI Coach data layer (founder order 2026-12-29).
-- Coach conversations, the structured user data profile, and the weekly
-- coach message persist server-side so they survive closing the site and
-- switching devices. RLS: every user reads/writes only their own rows.
-- Idempotent: safe to run twice.

create table if not exists public.coach_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  tab text not null default 'coach' check (tab in ('coach','fund')),
  role text not null check (role in ('user','ai')),
  content text not null,
  kind text not null default 'chat',
  week_key text,
  client_id text not null,
  created_at timestamptz not null default now(),
  unique (user_id, client_id)
);
create index if not exists coach_messages_user_time
  on public.coach_messages (user_id, created_at);
alter table public.coach_messages enable row level security;
drop policy if exists "own coach messages select" on public.coach_messages;
create policy "own coach messages select" on public.coach_messages
  for select using (auth.uid() = user_id);
drop policy if exists "own coach messages insert" on public.coach_messages;
create policy "own coach messages insert" on public.coach_messages
  for insert with check (auth.uid() = user_id);
drop policy if exists "own coach messages delete" on public.coach_messages;
create policy "own coach messages delete" on public.coach_messages
  for delete using (auth.uid() = user_id);

create table if not exists public.coach_profile (
  user_id uuid primary key,
  profile jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.coach_profile enable row level security;
drop policy if exists "own coach profile select" on public.coach_profile;
create policy "own coach profile select" on public.coach_profile
  for select using (auth.uid() = user_id);
drop policy if exists "own coach profile insert" on public.coach_profile;
create policy "own coach profile insert" on public.coach_profile
  for insert with check (auth.uid() = user_id);
drop policy if exists "own coach profile update" on public.coach_profile;
create policy "own coach profile update" on public.coach_profile
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "own coach profile delete" on public.coach_profile;
create policy "own coach profile delete" on public.coach_profile
  for delete using (auth.uid() = user_id);

create table if not exists public.coach_weekly (
  user_id uuid not null,
  week_key text not null,
  payload jsonb not null,
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (user_id, week_key)
);
alter table public.coach_weekly enable row level security;
drop policy if exists "own coach weekly select" on public.coach_weekly;
create policy "own coach weekly select" on public.coach_weekly
  for select using (auth.uid() = user_id);
drop policy if exists "own coach weekly insert" on public.coach_weekly;
create policy "own coach weekly insert" on public.coach_weekly
  for insert with check (auth.uid() = user_id);
drop policy if exists "own coach weekly update" on public.coach_weekly;
create policy "own coach weekly update" on public.coach_weekly
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "own coach weekly delete" on public.coach_weekly;
create policy "own coach weekly delete" on public.coach_weekly
  for delete using (auth.uid() = user_id);
