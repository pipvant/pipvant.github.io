-- v23: crypto payment orders (NOWPayments).
-- One row per checkout attempt. The crypto-pay Edge Function (service_role)
-- creates orders and marks them paid from signed IPN callbacks.
-- Users can read only their own orders; all writes are service_role only.

create table if not exists public.crypto_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  plan text not null check (plan in ('pro','elite')),
  billing text not null default 'monthly' check (billing in ('monthly','yearly')),
  price_usd numeric not null,
  np_invoice_id text,
  np_payment_id text,
  pay_currency text,
  status text not null default 'pending',
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

alter table public.crypto_orders enable row level security;

drop policy if exists "crypto_orders own read" on public.crypto_orders;
create policy "crypto_orders own read" on public.crypto_orders for select
  using (user_id = auth.uid());

drop policy if exists "crypto_orders founder read" on public.crypto_orders;
create policy "crypto_orders founder read" on public.crypto_orders for select
  using (public.ctrl_can('view'));
