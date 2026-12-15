-- Every server instance used to refresh its own Xero access token. Xero rotates the refresh
-- token on each refresh, so parallel refreshes raced to save theirs. Now one access token is
-- shared through this row (encrypted, like the refresh token), and only the instance holding
-- the refresh lock may refresh it; the others wait for the new token.

alter table public.xero_connections
  add column access_token_ciphertext text,
  add column access_expires_at timestamptz,
  add column refresh_locked_until timestamptz;

-- Takes the refresh lock if nobody holds it (or the holder's lease ran out).
create function public.xero_try_refresh_lock(p_seconds integer)
returns boolean
language sql
set search_path = public
as $$
  with claimed as (
    update public.xero_connections
    set refresh_locked_until = now() + make_interval(secs => p_seconds)
    where id = 1 and (refresh_locked_until is null or refresh_locked_until < now())
    returning 1
  )
  select exists (select 1 from claimed);
$$;

-- 002 grants execute on new functions to anon and authenticated by default.
revoke execute on function public.xero_try_refresh_lock(integer) from public, anon, authenticated;
grant execute on function public.xero_try_refresh_lock(integer) to service_role;
