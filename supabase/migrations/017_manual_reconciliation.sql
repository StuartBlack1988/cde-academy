-- Admins record payments and refunds made outside Payfast (EFT, cash, a refund paid from the
-- bank), so they show in every billing view and are reconciled in Xero against the right account.

-- Run on its own: a new enum value can't be used in the same transaction that adds it.
alter type public.order_type add value if not exists 'manual_payment';

alter table public.orders
  add column payment_method text not null default 'payfast'
    check (payment_method in ('payfast', 'eft', 'cash', 'other')),
  -- When the money actually arrived (manual payments); Payfast orders use created_at.
  add column paid_at timestamptz,
  -- The bank or payer reference, passed to Xero so its bank feed can match the payment.
  add column payment_reference text check (char_length(payment_reference) <= 100),
  add column recorded_by uuid references public.profiles (id),
  add column note text check (char_length(note) <= 500);

alter table public.platform_settings
  add column xero_bank_account_code text not null default '';

comment on column public.platform_settings.xero_bank_account_code is
  'Xero account code of the bank account that EFT and cash payments are received into and manual refunds are paid from.';

create table public.order_refunds (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders (id),
  amount_cents integer not null check (amount_cents > 0),
  -- bank_transfer and other are paid from the bank account; payfast was refunded in the Payfast dashboard.
  method text not null check (method in ('bank_transfer', 'payfast', 'other')),
  refunded_at timestamptz not null,
  reference text check (char_length(reference) <= 100),
  note text check (char_length(note) <= 500),
  ended_access boolean not null default false,
  recorded_by uuid not null references public.profiles (id),
  xero_credit_note_id text,
  credit_status public.job_status not null default 'pending',
  credit_error text,
  created_at timestamptz not null default now()
);

create index order_refunds_order_idx on public.order_refunds (order_id);

alter table public.order_refunds enable row level security;

create policy order_refunds_read on public.order_refunds
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.orders o
      where o.id = order_id and (o.payer_user_id = auth.uid() or (o.organisation_id is not null and o.organisation_id = public.my_org()))
    )
  );
