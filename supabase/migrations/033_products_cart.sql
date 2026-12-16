-- The catalogue and the cart. A product is something that can be put in the cart: for now a
-- course (its prices stay on courses), later downloads and webinars with a price of their own.
-- cart_items holds what a signed-in person has put in their cart; checking out turns lines
-- into orders (create_checkout), which now name their product.

create type public.product_kind as enum ('course', 'download', 'video');
create type public.cart_line_type as enum ('enrolment', 'seats', 'individual_extension', 'org_extension', 'hold_extension');

create table public.product_categories (
  id uuid primary key default gen_random_uuid(),
  kind public.product_kind not null,
  name text not null,
  slug text not null unique,
  sort integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  kind public.product_kind not null,
  category_id uuid references public.product_categories (id),
  course_id uuid unique references public.courses (id) on delete cascade,
  -- Null for courses: their individual, seat and extension prices stay on courses.
  price_cents integer check (price_cents >= 0),
  active boolean not null default true,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  check ((kind = 'course') = (course_id is not null))
);

create index products_kind_idx on public.products (kind, active, sort);

-- Every course has its product, however the course was made (the admin editor, scripts, tests).
create or replace function public.course_product()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  insert into public.products (kind, course_id) values ('course', new.id) on conflict (course_id) do nothing;
  return new;
end;
$$;

create trigger courses_product after insert on public.courses
  for each row execute function public.course_product();

insert into public.products (kind, course_id, sort)
select 'course', id, row_number() over (order by title)
from public.courses
on conflict (course_id) do nothing;

create table public.cart_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Whose seats, learners or seat hold the line is for.
  organisation_id uuid references public.organisations (id) on delete cascade,
  -- Who the line is invoiced to; null = the person. Cascades rather than nulls, so an
  -- organisation line can never be left invoiced to nobody.
  bill_to_organisation_id uuid references public.organisations (id) on delete cascade,
  line_type public.cart_line_type not null,
  product_id uuid not null references public.products (id) on delete cascade,
  quantity integer not null default 1 check (quantity between 1 and 1000),
  months integer check (months between 1 and 24),
  enrolment_ids uuid[] not null default '{}',
  hold_action text check (hold_action in ('extend', 'reinstate')),
  added_at timestamptz not null default now(),
  -- Lines not updated for 90 days are removed by the daily purge.
  updated_at timestamptz not null default now(),
  -- Organisation purchases are always invoiced to their organisation. (Written so that a null
  -- bill-to fails the check: a plain "=" with a null passes it.)
  constraint cart_org_lines_billed_to_org check (
    line_type not in ('seats', 'org_extension', 'hold_extension')
    or (organisation_id is not null and bill_to_organisation_id is not distinct from organisation_id)
  ),
  constraint cart_hold_action check ((line_type = 'hold_extension') = (hold_action is not null))
);

create index cart_items_user_idx on public.cart_items (user_id);
create index cart_items_updated_idx on public.cart_items (updated_at);
create unique index cart_enrolment_once on public.cart_items (user_id, product_id) where line_type = 'enrolment';
create unique index cart_seats_once on public.cart_items (user_id, organisation_id, product_id) where line_type = 'seats';
create unique index cart_hold_once on public.cart_items (user_id, organisation_id, product_id) where line_type = 'hold_extension';

-- Orders name their product. orders.course_id stays required until downloads and webinars
-- (phase 2) sell things with no course.
alter table public.orders add column product_id uuid references public.products (id);
update public.orders o set product_id = p.id from public.products p where p.course_id = o.course_id;
create index orders_product_idx on public.orders (product_id);

-- create_checkout fills in the product: the line's own, else its course's.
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
      checkout_id, payer_user_id, organisation_id, bill_to_organisation_id, course_id, product_id, type,
      quantity, unit_amount_cents, amount_cents, refund_percent, access_months, metadata, status,
      payment_method, paid_at, payment_reference, recorded_by, note
    )
    select v_checkout, p_payer, line.organisation_id, line.bill_to_organisation_id, line.course_id,
      coalesce(line.product_id, (select p.id from public.products p where p.course_id = line.course_id)),
      line.type, line.quantity, line.unit_amount_cents, line.amount_cents, line.refund_percent, line.access_months,
      coalesce(line.metadata, '{}'::jsonb), v_status,
      coalesce(line.payment_method, 'payfast'), line.paid_at, line.payment_reference, line.recorded_by, line.note
    from jsonb_to_record(v_line) as line(
      organisation_id uuid, bill_to_organisation_id uuid, course_id uuid, product_id uuid, type public.order_type,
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

-- 002 grants execute on new functions to anon and authenticated by default.
revoke execute on function
  public.create_checkout(uuid, jsonb, boolean, uuid[]),
  public.course_product()
from public, anon, authenticated;

alter table public.product_categories enable row level security;
alter table public.products enable row level security;
alter table public.cart_items enable row level security;

create policy product_categories_read on public.product_categories
  for select to anon, authenticated using (true);

create policy products_read on public.products
  for select to anon, authenticated using (active or public.is_admin());

create policy cart_items_own on public.cart_items
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
