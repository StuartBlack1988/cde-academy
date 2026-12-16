-- A checkout is one payment (one Payfast payment, or one payment an admin records) and groups
-- the orders it pays for: one order per thing bought. Each party billed in a checkout gets its
-- own Xero invoice (checkout_invoices): the organisation (with its VAT number) or the person.
-- Invoicing moves from orders to checkout_invoices; provisioning stays on each order.

create table public.checkouts (
  id uuid primary key default gen_random_uuid(),
  payer_user_id uuid not null references public.profiles (id),
  status public.order_status not null default 'pending',
  amount_cents integer not null check (amount_cents >= 0),
  -- Payfast's id for the payment; copied onto each of the checkout's orders for refunds.
  pf_payment_id text unique,
  -- Cart items this checkout pays for, removed from the cart when it is paid.
  cart_item_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

create index checkouts_payer_idx on public.checkouts (payer_user_id);
create index checkouts_status_idx on public.checkouts (status, created_at);

-- One Xero invoice per party billed in a checkout. bill_to_organisation_id null = the person.
create table public.checkout_invoices (
  id uuid primary key default gen_random_uuid(),
  checkout_id uuid not null references public.checkouts (id) on delete cascade,
  bill_to_organisation_id uuid references public.organisations (id),
  amount_cents integer not null check (amount_cents >= 0),
  xero_invoice_id text,
  invoice_status public.job_status not null default 'pending',
  invoice_error text,
  invoice_failures integer not null default 0,
  invoice_retry_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index checkout_invoices_party
  on public.checkout_invoices (checkout_id, coalesce(bill_to_organisation_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index checkout_invoices_bill_to_idx on public.checkout_invoices (bill_to_organisation_id);
create index checkout_invoices_status_idx on public.checkout_invoices (invoice_status);

comment on column public.checkout_invoices.invoice_failures is 'Failed invoicing tries since the last success or admin retry.';
comment on column public.checkout_invoices.invoice_retry_at is 'Invoicing is not tried again before this time.';
comment on column public.checkout_invoices.invoice_error is 'Why invoicing last failed; cleared when it succeeds.';

alter table public.orders
  add column checkout_id uuid references public.checkouts (id) on delete cascade,
  -- Who the order is invoiced to: an organisation, or null for the person who paid.
  add column bill_to_organisation_id uuid references public.organisations (id);

-- Every existing order becomes a checkout of one order with one invoice, keeping the order's id
-- for both: Payfast payments in flight name the order id, and Xero invoices carry it as reference.
insert into public.checkouts (id, payer_user_id, status, amount_cents, pf_payment_id, created_at)
select id, payer_user_id, status, amount_cents, pf_payment_id, created_at from public.orders;

insert into public.checkout_invoices (
  id, checkout_id, bill_to_organisation_id, amount_cents, xero_invoice_id,
  invoice_status, invoice_error, invoice_failures, invoice_retry_at, created_at
)
select id, id, organisation_id, amount_cents, xero_invoice_id,
  invoice_status, invoice_error, invoice_failures, invoice_retry_at, created_at
from public.orders;

update public.orders set checkout_id = id, bill_to_organisation_id = organisation_id;

alter table public.orders alter column checkout_id set not null;
create index orders_checkout_idx on public.orders (checkout_id);

-- Several orders now share one Payfast payment; the checkout holds the unique id.
alter table public.orders drop constraint orders_pf_payment_id_key;

drop index if exists public.orders_status_idx;
alter table public.orders
  drop column xero_invoice_id,
  drop column invoice_status,
  drop column invoice_error,
  drop column invoice_failures,
  drop column invoice_retry_at;
create index orders_status_idx on public.orders (status, provision_status);

-- Starts a checkout: the checkout, its orders and one invoice per party, in one transaction.
-- p_lines is an array of orders (the columns below). p_paid records a payment already received
-- (an admin-recorded payment, or a free one). An invoice for R0 needs no Xero invoice.
-- Returns the new orders' ids in the order of p_lines.
create or replace function public.create_checkout(
  p_payer uuid,
  p_lines jsonb,
  p_paid boolean default false,
  p_cart_items uuid[] default '{}'
) returns table (checkout_id uuid, order_id uuid)
language plpgsql
set search_path = public
as $$
#variable_conflict use_column
declare
  v_checkout uuid;
  v_status public.order_status := case when p_paid then 'paid' else 'pending' end;
  v_line jsonb;
  v_order uuid;
begin
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'A checkout needs at least one line';
  end if;

  insert into public.checkouts (payer_user_id, status, amount_cents, cart_item_ids)
  select p_payer, v_status, sum((line ->> 'amount_cents')::integer), coalesce(p_cart_items, '{}')
  from jsonb_array_elements(p_lines) as line
  returning id into v_checkout;

  for v_line in select value from jsonb_array_elements(p_lines) with ordinality as e(value, n) order by n loop
    insert into public.orders (
      checkout_id, payer_user_id, organisation_id, bill_to_organisation_id, course_id, type,
      quantity, unit_amount_cents, amount_cents, refund_percent, access_months, metadata, status,
      payment_method, paid_at, payment_reference, recorded_by, note
    )
    select v_checkout, p_payer, line.organisation_id, line.bill_to_organisation_id, line.course_id, line.type,
      line.quantity, line.unit_amount_cents, line.amount_cents, line.refund_percent, line.access_months,
      coalesce(line.metadata, '{}'::jsonb), v_status,
      coalesce(line.payment_method, 'payfast'), line.paid_at, line.payment_reference, line.recorded_by, line.note
    from jsonb_to_record(v_line) as line(
      organisation_id uuid, bill_to_organisation_id uuid, course_id uuid, type public.order_type,
      quantity integer, unit_amount_cents integer, amount_cents integer, refund_percent integer,
      access_months integer, metadata jsonb, payment_method text, paid_at timestamptz,
      payment_reference text, recorded_by uuid, note text
    )
    returning id into v_order;
    checkout_id := v_checkout;
    order_id := v_order;
    return next;
  end loop;

  insert into public.checkout_invoices (checkout_id, bill_to_organisation_id, amount_cents, invoice_status)
  select v_checkout, o.bill_to_organisation_id, sum(o.amount_cents),
    case when sum(o.amount_cents) = 0 then 'complete'::public.job_status else 'pending'::public.job_status end
  from public.orders o
  where o.checkout_id = v_checkout
  group by o.bill_to_organisation_id;
end;
$$;

-- Payfast confirmed the payment: the checkout and all its orders become paid together.
-- False when it was already paid (a repeated notification).
create or replace function public.mark_checkout_paid(p_checkout uuid, p_pf_payment_id text)
returns boolean
language plpgsql
set search_path = public
as $$
begin
  update public.checkouts
  set status = 'paid', pf_payment_id = p_pf_payment_id
  where id = p_checkout and status = 'pending';
  if not found then
    return false;
  end if;
  update public.orders
  set status = 'paid', pf_payment_id = p_pf_payment_id
  where checkout_id = p_checkout and status = 'pending';
  return true;
end;
$$;

-- 002 grants execute on new functions to anon and authenticated by default.
-- These change money state, so only the service role may call them.
revoke execute on function
  public.create_checkout(uuid, jsonb, boolean, uuid[]),
  public.mark_checkout_paid(uuid, text)
from public, anon, authenticated;

alter table public.checkouts enable row level security;
alter table public.checkout_invoices enable row level security;

create policy checkouts_scope on public.checkouts
  for select to authenticated using (
    payer_user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.orders o
      where o.checkout_id = checkouts.id and o.bill_to_organisation_id = public.my_org()
    )
  );

create policy checkout_invoices_scope on public.checkout_invoices
  for select to authenticated using (
    public.is_admin()
    or bill_to_organisation_id = public.my_org()
    or exists (select 1 from public.checkouts c where c.id = checkout_invoices.checkout_id and c.payer_user_id = auth.uid())
  );
