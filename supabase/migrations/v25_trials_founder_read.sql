-- v25: founder read access to trials (Control funnel "بدء تجربة" count).
-- trials previously had no founder policy, so Control could not count trial starts.
-- Read-only for founders via ctrl_is_founder(); user policies unchanged.
drop policy if exists trials_founder_read on public.trials;
create policy trials_founder_read on public.trials
  for select to authenticated
  using (public.ctrl_is_founder());
