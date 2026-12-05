-- v26: Share Backgrounds (admin-managed photo/video backgrounds for the Share Studio)
-- Public reads ONLY published rows; founder + team members with 'sharebg' permission manage everything.
-- Files live in the public-read storage bucket 'share-bg' (writes restricted the same way).

create table if not exists public.share_backgrounds (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('photo','video')),
  title text not null default '',
  tags text[] not null default '{}',
  category text not null default 'Abstract',
  pro boolean not null default false,
  status text not null default 'draft' check (status in ('draft','published')),
  sort int not null default 0,
  focus_x numeric not null default 50,
  focus_y numeric not null default 50,
  tone text not null default 'dark' check (tone in ('light','dark')),
  file_path text not null,
  thumb_path text,
  poster_path text,
  width int,
  height int,
  duration numeric,
  uses int not null default 0,
  shares int not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.share_backgrounds enable row level security;

drop policy if exists "sharebg public read published" on public.share_backgrounds;
create policy "sharebg public read published" on public.share_backgrounds
  for select using (status = 'published');

drop policy if exists "sharebg team all" on public.share_backgrounds;
create policy "sharebg team all" on public.share_backgrounds
  for all using (public.ctrl_can('sharebg')) with check (public.ctrl_can('sharebg'));

-- usage counters (anon-callable, only increments)
create or replace function public.sb_bump(bg_id uuid, kind text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if kind = 'use' then
    update public.share_backgrounds set uses = uses + 1 where id = bg_id and status = 'published';
  elsif kind = 'share' then
    update public.share_backgrounds set shares = shares + 1 where id = bg_id and status = 'published';
  end if;
end $$;
grant execute on function public.sb_bump(uuid, text) to anon, authenticated;

-- storage bucket (public read; writes restricted to founder / 'sharebg' team)
insert into storage.buckets (id, name, public) values ('share-bg','share-bg', true)
on conflict (id) do update set public = true;

drop policy if exists "share-bg public read" on storage.objects;
create policy "share-bg public read" on storage.objects
  for select using (bucket_id = 'share-bg');

drop policy if exists "share-bg team write" on storage.objects;
create policy "share-bg team write" on storage.objects
  for insert with check (bucket_id = 'share-bg' and public.ctrl_can('sharebg'));

drop policy if exists "share-bg team update" on storage.objects;
create policy "share-bg team update" on storage.objects
  for update using (bucket_id = 'share-bg' and public.ctrl_can('sharebg'))
  with check (bucket_id = 'share-bg' and public.ctrl_can('sharebg'));

drop policy if exists "share-bg team delete" on storage.objects;
create policy "share-bg team delete" on storage.objects
  for delete using (bucket_id = 'share-bg' and public.ctrl_can('sharebg'));
