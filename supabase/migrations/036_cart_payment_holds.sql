-- Cart lines while a payment for them is open, and receipts that keep waiting.
--
-- 1. A line's updated_at is set by the database whenever what it asks for changes, so it can be
--    compared with the time a checkout started (both from the database's clock).
-- 2. A paid checkout removes only the cart lines it paid for as they were: a line changed after
--    the checkout started stays in the cart.
-- 3. While a checkout is pending (for a while after it starts, until the person comes back from
--    Payfast having cancelled, or releases it), its lines can't be paid for again or changed;
--    cart_released_at records an early release.
-- 4. An organisation can have both a seat hold extension and a reinstatement for a course in its
--    cart (different pools).
-- 5. receipt_check_at spaces out looking again at a receipt that can't go yet, so a few stuck
--    ones can't keep the rest waiting.

create or replace function public.cart_items_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.updated_at := now();
  elsif (new.quantity, new.months, new.enrolment_ids, new.hold_action, new.bill_to_organisation_id, new.organisation_id, new.product_id, new.line_type)
    is distinct from (old.quantity, old.months, old.enrolment_ids, old.hold_action, old.bill_to_organisation_id, old.organisation_id, old.product_id, old.line_type) then
    new.updated_at := now();
  end if;
  return new;
end;
$$;

create trigger cart_items_touch
before insert or update on public.cart_items
for each row execute function public.cart_items_touch();

alter table public.checkouts add column cart_released_at timestamptz;
alter table public.checkouts add column receipt_check_at timestamptz;

drop index if exists public.checkouts_receipt_due_idx;
create index checkouts_receipt_due_idx on public.checkouts (receipt_check_at nulls first, created_at)
  where status = 'paid' and receipt_sent_at is null;
create index checkouts_pending_payer_idx on public.checkouts (payer_user_id, created_at) where status = 'pending';

drop index if exists public.cart_hold_once;
create unique index cart_hold_once on public.cart_items (user_id, organisation_id, product_id, hold_action) where line_type = 'hold_extension';

create or replace function public.mark_checkout_paid(p_checkout uuid, p_pf_payment_id text)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  v_cart uuid[];
  v_payer uuid;
  v_started timestamptz;
begin
  update public.checkouts
  set status = 'paid', pf_payment_id = p_pf_payment_id
  where id = p_checkout and status = 'pending'
  returning cart_item_ids, payer_user_id, created_at into v_cart, v_payer, v_started;
  if not found then
    return false;
  end if;
  update public.orders
  set status = 'paid', pf_payment_id = p_pf_payment_id
  where checkout_id = p_checkout and status = 'pending';
  -- Only lines unchanged since the checkout started: what was paid for. A line changed since
  -- (more seats, other months) stays for the person to look at.
  delete from public.cart_items where id = any(v_cart) and user_id = v_payer and updated_at <= v_started;
  return true;
end;
$$;

revoke execute on function public.mark_checkout_paid(uuid, text) from public, anon, authenticated;
