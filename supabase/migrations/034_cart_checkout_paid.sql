-- When a checkout is paid, the cart lines it paid for leave the cart, in the same transaction
-- as the payment is recorded. (A cancelled or abandoned checkout leaves the cart as it was.)
create or replace function public.mark_checkout_paid(p_checkout uuid, p_pf_payment_id text)
returns boolean
language plpgsql
set search_path = public
as $$
declare
  v_cart uuid[];
  v_payer uuid;
begin
  update public.checkouts
  set status = 'paid', pf_payment_id = p_pf_payment_id
  where id = p_checkout and status = 'pending'
  returning cart_item_ids, payer_user_id into v_cart, v_payer;
  if not found then
    return false;
  end if;
  update public.orders
  set status = 'paid', pf_payment_id = p_pf_payment_id
  where checkout_id = p_checkout and status = 'pending';
  delete from public.cart_items where id = any(v_cart) and user_id = v_payer;
  return true;
end;
$$;

revoke execute on function public.mark_checkout_paid(uuid, text) from public, anon, authenticated;
