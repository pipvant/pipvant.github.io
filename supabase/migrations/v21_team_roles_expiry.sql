-- v21: team roles, internal notes, expiring access (Control "الفريق" upgrade)
-- Additive only: 3 new columns + ctrl_can now also honours expires_at.
-- Existing rows: role/note null, expires_at null = permanent (unchanged behaviour).

alter table public.control_team add column if not exists role text;
alter table public.control_team add column if not exists note text;
alter table public.control_team add column if not exists expires_at timestamptz;

create or replace function public.ctrl_can(perm text) returns boolean
language sql stable security definer set search_path = public as $$
  select public.ctrl_is_founder() or exists (
    select 1 from public.control_team t
    where t.user_id = auth.uid()
      and t.is_active
      and (t.expires_at is null or t.expires_at > now())
      and coalesce((t.permissions ->> perm)::boolean, false)
  )
$$;
