-- Rate limits shared by every server instance (lib/http.ts limitBy), and indexes for
-- foreign keys the portals and the background worker filter on.

create table public.rate_limits (
  -- A SHA-256 of the bucket and IP or account, so no address or email is stored.
  key text primary key,
  hits integer not null,
  reset_at timestamptz not null
);

alter table public.rate_limits enable row level security;
-- No browser policies, as for xero_connections and audit_log: the service role only.
revoke all on public.rate_limits from anon, authenticated;

-- Counts one request against the key and says whether it is within p_max for the current
-- window. A fixed window: the count starts again once reset_at has passed.
create function public.rate_limit_hit(p_key text, p_max integer, p_window_seconds integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hits integer;
begin
  insert into public.rate_limits as r (key, hits, reset_at)
  values (p_key, 1, now() + make_interval(secs => p_window_seconds))
  on conflict (key) do update
    set hits = case when r.reset_at <= now() then 1 else r.hits + 1 end,
        reset_at = case when r.reset_at <= now() then now() + make_interval(secs => p_window_seconds) else r.reset_at end
  returning hits into v_hits;
  return v_hits <= p_max;
end;
$$;

-- 002 grants execute on new functions to anon and authenticated by default.
revoke execute on function public.rate_limit_hit(text, integer, integer) from public, anon, authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;

create index rate_limits_reset_idx on public.rate_limits (reset_at);

-- Admin Billing tab: an order's enrolments.
create index if not exists enrolments_order_idx on public.enrolments (order_id);
create index if not exists enrolments_course_idx on public.enrolments (course_id);
-- Student portal: seats accepted by a person.
create index if not exists seat_assignments_user_idx on public.seat_assignments (user_id);
-- Student billing history and refund checks.
create index if not exists refund_requests_payer_idx on public.refund_requests (payer_user_id);
create index if not exists orders_course_idx on public.orders (course_id);
-- Admin Users tab lists the newest people first.
create index if not exists profiles_created_idx on public.profiles (created_at desc);
