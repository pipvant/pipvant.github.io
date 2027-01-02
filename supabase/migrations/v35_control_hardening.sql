-- v35: Control hardening (audit 2027-01-02). Reversible: re-run v20/v21 policy blocks to roll back.
-- 1) MFA enforced server-side: if the user has a verified TOTP factor, Control
--    permissions require an aal2 token. No factor enrolled = unchanged (no lockout).
create or replace function public.ctrl_mfa_ok() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      or not exists (
        select 1 from auth.mfa_factors f
        where f.user_id = auth.uid() and f.status = 'verified'
      )
$$;

create or replace function public.ctrl_can(perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.ctrl_mfa_ok() and (
    public.ctrl_is_founder() or exists (
      select 1 from public.control_team t
      where t.user_id = auth.uid()
        and t.is_active
        and (t.expires_at is null or t.expires_at > now())
        and coalesce((t.permissions ->> perm)::boolean, false)
    )
  )
$$;

-- 2) Per-permission SELECT: replace blanket 'team view' read-everything policies.
--    Each table now requires its own section permission (founder passes via ctrl_can).
do $$
declare r record;
begin
  for r in select * from (values
    ('profiles','users'), ('trades','view'), ('firms','firms'),
    ('page_views','view'), ('messages','inbox'), ('promo_codes','promos'),
    ('notifications','notifs'), ('grants','users'), ('gift_codes','users'),
    ('app_settings','view'), ('firm_overrides','firms'),
    ('audit_log','audit'), ('draws','users'),
    ('promo_redemptions','promos'), ('firm_codes','promos')
  ) as v(tbl, perm) loop
    execute format('drop policy if exists "team view" on public.%I', r.tbl);
    execute format('drop policy if exists "team select" on public.%I', r.tbl);
    execute format(
      'create policy "team select" on public.%I for select using (public.ctrl_can(%L))',
      r.tbl, r.perm);
  end loop;
end $$;

-- crypto_orders read: revenue/plans permission, not generic view (v23 used 'view')
drop policy if exists "crypto_orders founder read" on public.crypto_orders;
drop policy if exists "team select" on public.crypto_orders;
create policy "team select" on public.crypto_orders for select
  using (public.ctrl_can('plans'));

-- 3) app_settings writes are per-key: plans->'plans', flags->'flags', banner->'flags'
drop policy if exists "team settings insert" on public.app_settings;
drop policy if exists "team settings update" on public.app_settings;
create policy "team settings insert" on public.app_settings for insert
  with check (
    (key = 'plans'  and public.ctrl_can('plans')) or
    (key = 'flags'  and public.ctrl_can('flags')) or
    (key = 'banner' and public.ctrl_can('flags'))
  );
create policy "team settings update" on public.app_settings for update
  using (
    (key = 'plans'  and public.ctrl_can('plans')) or
    (key = 'flags'  and public.ctrl_can('flags')) or
    (key = 'banner' and public.ctrl_can('flags'))
  )
  with check (
    (key = 'plans'  and public.ctrl_can('plans')) or
    (key = 'flags'  and public.ctrl_can('flags')) or
    (key = 'banner' and public.ctrl_can('flags'))
  );

-- 4) Audit insert: any Control member with any permission may append own rows
--    (was: required 'view', so write-only members silently lost audit rows).
drop policy if exists "team audit insert" on public.audit_log;
create policy "team audit insert" on public.audit_log for insert
  with check (
    actor_id = auth.uid() and public.ctrl_mfa_ok() and (
      public.ctrl_is_founder() or exists (
        select 1 from public.control_team t
        where t.user_id = auth.uid() and t.is_active
          and (t.expires_at is null or t.expires_at > now())
      )
    )
  );
