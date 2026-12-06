-- v31: founder (Control) access to render jobs + rendered files for support
create policy render_jobs_founder_read on public.render_jobs
  for select to authenticated using (public.ctrl_is_founder());
create policy render_jobs_founder_update on public.render_jobs
  for update to authenticated using (public.ctrl_is_founder()) with check (public.ctrl_is_founder());
create policy renders_founder_read on storage.objects
  for select to authenticated using (bucket_id = 'renders' and public.ctrl_is_founder());
