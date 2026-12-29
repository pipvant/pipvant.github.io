-- v34: coach hardening (audit 2026-12-29). Idempotent.
alter table public.coach_messages add constraint coach_messages_kind_chk check (kind in ('chat','card')) not valid;
alter table public.coach_messages add constraint coach_messages_len_chk check (char_length(content)<=20000 and char_length(client_id)<=120) not valid;
alter table public.coach_weekly add constraint coach_weekly_key_chk check (char_length(week_key)<=40) not valid;
