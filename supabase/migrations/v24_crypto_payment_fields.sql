-- v24: on-page crypto payment fields (direct NOWPayments payments)
alter table public.crypto_orders add column if not exists pay_amount numeric;
alter table public.crypto_orders add column if not exists pay_address text;
