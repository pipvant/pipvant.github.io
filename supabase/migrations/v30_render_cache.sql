-- v30: render result cache key
alter table public.render_jobs add column if not exists cache_key text;
create index if not exists render_jobs_cache_key_idx on public.render_jobs(cache_key) where status = 'done';
