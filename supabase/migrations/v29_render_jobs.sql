-- v29: server-side render jobs for Share Studio video export
create table if not exists public.render_jobs(
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  bg_id uuid references public.share_backgrounds(id),
  bg_path text,
  bg_kind text not null default 'video',
  fmt text not null,
  width int not null,
  height int not null,
  duration numeric not null default 6,
  settings jsonb not null default '{}'::jsonb,
  trade jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  result_path text,
  error text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
alter table public.render_jobs enable row level security;
drop policy if exists "render own insert" on public.render_jobs;
create policy "render own insert" on public.render_jobs for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists "render own read" on public.render_jobs;
create policy "render own read" on public.render_jobs for select to authenticated using (auth.uid() = user_id);

insert into storage.buckets(id, name, public) values ('renders', 'renders', false)
on conflict (id) do nothing;
drop policy if exists "renders own read" on storage.objects;
create policy "renders own read" on storage.objects for select to authenticated
  using (bucket_id = 'renders' and (storage.foldername(name))[1] = auth.uid()::text);
drop policy if exists "renders own upload" on storage.objects;
create policy "renders own upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'renders' and (storage.foldername(name))[1] = auth.uid()::text);
