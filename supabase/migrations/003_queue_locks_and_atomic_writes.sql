-- Locks and atomic helpers so retries and parallel runs cannot pay, grant or
-- count anything twice. Every function here is for the service role only.

-- One background run at a time. A trigger that finds the lock held asks the
-- running worker for another pass instead of starting a second run.
alter table public.platform_settings
  add column queue_locked_until timestamptz,
  add column queue_rerun boolean not null default false;

-- Lets a refund that was left in "processing" by a crashed request be picked up again.
alter table public.refund_requests
  add column processing_started_at timestamptz;

-- A paid order can extend each enrolment once, however often it is retried.
create unique index enrolment_extensions_once
  on public.enrolment_extensions (enrolment_id, order_id)
  where order_id is not null;

create function public.queue_try_lock(p_seconds integer)
returns boolean
language sql
set search_path = public
as $$
  with claimed as (
    update public.platform_settings
    set queue_locked_until = now() + make_interval(secs => p_seconds),
        queue_rerun = false
    where id = 1 and (queue_locked_until is null or queue_locked_until < now())
    returning 1
  )
  select exists (select 1 from claimed);
$$;

create function public.queue_request_rerun()
returns void
language sql
set search_path = public
as $$
  update public.platform_settings set queue_rerun = true where id = 1;
$$;

-- Extends the lock. With p_new_pass the holder also takes the pending rerun request.
create function public.queue_renew(p_seconds integer, p_new_pass boolean)
returns void
language sql
set search_path = public
as $$
  update public.platform_settings
  set queue_locked_until = now() + make_interval(secs => p_seconds),
      queue_rerun = case when p_new_pass then false else queue_rerun end
  where id = 1;
$$;

-- Releases the lock unless a rerun was requested (then returns false and keeps it).
-- p_force releases it either way.
create function public.queue_unlock(p_force boolean)
returns boolean
language sql
set search_path = public
as $$
  with released as (
    update public.platform_settings
    set queue_locked_until = null
    where id = 1 and (p_force or not queue_rerun)
    returning 1
  )
  select exists (select 1 from released);
$$;

-- Takes one seat if one is left and the pool has not lapsed.
create function public.reserve_seat(p_pool uuid)
returns boolean
language sql
set search_path = public
as $$
  with taken as (
    update public.seat_pools
    set seats_left = seats_left - 1
    where id = p_pool and seats_left > 0 and hold_until > now()
    returning 1
  )
  select exists (select 1 from taken);
$$;

create function public.release_seats(p_pool uuid, p_count integer)
returns void
language sql
set search_path = public
as $$
  update public.seat_pools
  set seats_left = least(seats_purchased, seats_left + p_count)
  where id = p_pool and p_count > 0;
$$;

-- Moves the access end date and records the extension in one transaction.
-- Returns false if this order already extended this enrolment. Raises if the
-- enrolment changed since the caller read it, so the caller retries with fresh data.
create function public.apply_extension(
  p_enrolment uuid,
  p_months integer,
  p_source public.extension_source,
  p_order uuid,
  p_actor uuid,
  p_expected_end timestamptz,
  p_new_end timestamptz
)
returns boolean
language plpgsql
set search_path = public
as $$
begin
  if p_order is not null and exists (
    select 1 from public.enrolment_extensions
    where enrolment_id = p_enrolment and order_id = p_order
  ) then
    return false;
  end if;

  update public.enrolments
  set access_ends_at = p_new_end, lms_access = 'open', revoke_reason = null
  where id = p_enrolment
    and access_ends_at = p_expected_end
    and revoke_reason is distinct from 'refunded';
  if not found then
    raise exception 'The enrolment changed while it was being extended. Try again.';
  end if;

  insert into public.enrolment_extensions (enrolment_id, months, source, order_id, actor_id)
  values (p_enrolment, p_months, p_source, p_order, p_actor);
  return true;
end;
$$;

-- 002 grants execute on new functions to anon and authenticated by default.
-- These change money and access state, so only the service role may call them.
revoke execute on function
  public.queue_try_lock(integer),
  public.queue_request_rerun(),
  public.queue_renew(integer, boolean),
  public.queue_unlock(boolean),
  public.reserve_seat(uuid),
  public.release_seats(uuid, integer),
  public.apply_extension(uuid, integer, public.extension_source, uuid, uuid, timestamptz, timestamptz)
from public, anon, authenticated;

grant execute on function
  public.queue_try_lock(integer),
  public.queue_request_rerun(),
  public.queue_renew(integer, boolean),
  public.queue_unlock(boolean),
  public.reserve_seat(uuid),
  public.release_seats(uuid, integer),
  public.apply_extension(uuid, integer, public.extension_source, uuid, uuid, timestamptz, timestamptz)
to service_role;
