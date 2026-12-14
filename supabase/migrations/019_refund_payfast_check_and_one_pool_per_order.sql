-- Two safety nets for money: a Payfast refund whose outcome is unknown is never sent again
-- without an admin checking Payfast first, and a seat order can only ever create one seat pool.

-- Set just before a Payfast refund is sent and cleared once its result is saved. While it is
-- set, the request can't be picked up for processing again (not even after it goes stale), so a
-- refund that timed out, or a request that crashed mid-call, is not refunded twice.
-- Holds { pfPaymentId, amountCents, startedAt, refundId?, problem? }.
alter table public.refund_requests
  add column payfast_check jsonb;

comment on column public.refund_requests.payfast_check is
  'A Payfast refund that was sent but whose result is not saved. An admin checks Payfast and confirms whether it went through before processing continues.';

-- provisionOrder checks for an existing pool before inserting; this makes the database enforce it.
-- If this fails, an order already has two pools: keep the one with seats_left matching what was
-- used, delete the other, then run this again. To find them:
--   select order_id, count(*) from public.seat_pools group by order_id having count(*) > 1;
create unique index seat_pools_order_once on public.seat_pools (order_id);
