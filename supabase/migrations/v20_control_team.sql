-- v20: Control team access (founder delegates dashboard access with per-section permissions)
-- Additive only: new table + helper functions + permissive policies.
-- Existing founder/app policies are untouched (permissive policies OR together).

create table if not exists public.control_team (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique,
  display_name text,
  permissions jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  granted_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.control_team enable row level security;

create or replace function public.ctrl_is_founder() returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() in ('ed6c93e6-209e-4e6d-b40a-c2965a4d18b2','38b5a8b3-47dd-490d-9cba-8bd7b0e31000')
$$;

create or replace function public.ctrl_can(perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.ctrl_is_founder() or exists (
    select 1 from public.control_team t
    where t.user_id = auth.uid()
      and t.is_active
      and coalesce((t.permissions ->> perm)::boolean, false)
  )
$$;

-- control_team itself: founder manages everything, member reads own row
drop policy if exists "control_team founder all" on public.control_team;
create policy "control_team founder all" on public.control_team for all
  using (public.ctrl_is_founder()) with check (public.ctrl_is_founder());
drop policy if exists "control_team member read own" on public.control_team;
create policy "control_team member read own" on public.control_team for select
  using (user_id = auth.uid());

-- Team read access ('view' permission) on every table Control loads
do $$
declare t text;
begin
  foreach t in array array[
    'profiles','trades','firms','page_views','messages','promo_codes',
    'notifications','grants','gift_codes','app_settings','firm_overrides',
    'audit_log','draws','promo_redemptions','firm_codes'
  ] loop
    execute format('drop policy if exists "team view" on public.%I', t);
    execute format('create policy "team view" on public.%I for select using (public.ctrl_can(''view''))', t);
  end loop;
end $$;

-- Inbox: reply / status updates on messages, reply notifications
drop policy if exists "team inbox update" on public.messages;
create policy "team inbox update" on public.messages for update
  using (public.ctrl_can('inbox')) with check (public.ctrl_can('inbox'));
drop policy if exists "team notif insert" on public.notifications;
create policy "team notif insert" on public.notifications for insert
  with check (public.ctrl_can('inbox') or public.ctrl_can('notifs'));
drop policy if exists "team notif manage" on public.notifications;
create policy "team notif manage" on public.notifications for update
  using (public.ctrl_can('notifs')) with check (public.ctrl_can('notifs'));
drop policy if exists "team notif delete" on public.notifications;
create policy "team notif delete" on public.notifications for delete
  using (public.ctrl_can('notifs'));

-- Users: plan grants + profile moderation
drop policy if exists "team grants write" on public.grants;
create policy "team grants write" on public.grants for insert
  with check (public.ctrl_can('users'));
drop policy if exists "team grants update" on public.grants;
create policy "team grants update" on public.grants for update
  using (public.ctrl_can('users')) with check (public.ctrl_can('users'));
drop policy if exists "team grants delete" on public.grants;
create policy "team grants delete" on public.grants for delete
  using (public.ctrl_can('users'));
drop policy if exists "team profiles update" on public.profiles;
create policy "team profiles update" on public.profiles for update
  using (public.ctrl_can('users')) with check (public.ctrl_can('users'));

-- Promos: promo codes, gift codes, firm codes, draws
do $$
declare t text;
begin
  foreach t in array array['promo_codes','gift_codes','firm_codes','draws'] loop
    execute format('drop policy if exists "team promos insert" on public.%I', t);
    execute format('create policy "team promos insert" on public.%I for insert with check (public.ctrl_can(''promos''))', t);
    execute format('drop policy if exists "team promos update" on public.%I', t);
    execute format('create policy "team promos update" on public.%I for update using (public.ctrl_can(''promos'')) with check (public.ctrl_can(''promos''))', t);
    execute format('drop policy if exists "team promos delete" on public.%I', t);
    execute format('create policy "team promos delete" on public.%I for delete using (public.ctrl_can(''promos''))', t);
  end loop;
end $$;

-- Plans / flags / settings all live in app_settings
drop policy if exists "team settings insert" on public.app_settings;
create policy "team settings insert" on public.app_settings for insert
  with check (public.ctrl_can('plans') or public.ctrl_can('flags') or public.ctrl_can('settings'));
drop policy if exists "team settings update" on public.app_settings;
create policy "team settings update" on public.app_settings for update
  using (public.ctrl_can('plans') or public.ctrl_can('flags') or public.ctrl_can('settings'))
  with check (public.ctrl_can('plans') or public.ctrl_can('flags') or public.ctrl_can('settings'));

-- Firms: overrides only (firms table itself stays scraper-owned)
drop policy if exists "team firms insert" on public.firm_overrides;
create policy "team firms insert" on public.firm_overrides for insert
  with check (public.ctrl_can('firms'));
drop policy if exists "team firms update" on public.firm_overrides;
create policy "team firms update" on public.firm_overrides for update
  using (public.ctrl_can('firms')) with check (public.ctrl_can('firms'));
drop policy if exists "team firms delete" on public.firm_overrides;
create policy "team firms delete" on public.firm_overrides for delete
  using (public.ctrl_can('firms'));

-- Audit: team members log their own actions (founder already covered by ctrl_can)
drop policy if exists "team audit insert" on public.audit_log;
create policy "team audit insert" on public.audit_log for insert
  with check (actor_id = auth.uid() and public.ctrl_can('view'));
