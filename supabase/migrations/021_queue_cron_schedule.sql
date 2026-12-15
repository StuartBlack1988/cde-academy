-- Runs the order worker every 10 minutes. Vercel's Hobby plan only allows daily crons, so
-- pg_cron calls /api/cron/queue through pg_net instead.
--
-- The token pg_cron sends is generated here and kept in Vault: it never leaves the database,
-- and the route checks it with queue_cron_token_ok(). The site's address is a Vault secret
-- named queue_cron_url, set once per environment (it is not in this file, so a local stack
-- doesn't call production). Without it the job does nothing:
--   select vault.create_secret('https://your-site.example', 'queue_cron_url');

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'queue_cron_token') then
    perform vault.create_secret(
      encode(extensions.gen_random_bytes(32), 'hex'),
      'queue_cron_token',
      'Bearer token pg_cron sends to /api/cron/queue'
    );
  end if;
end;
$$;

-- Hashes are compared so the time taken doesn't depend on how much of the token matched.
create function public.queue_cron_token_ok(p_token text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from vault.decrypted_secrets
    where name = 'queue_cron_token'
      and extensions.digest(decrypted_secret, 'sha256') = extensions.digest(coalesce(p_token, ''), 'sha256')
  );
$$;

revoke execute on function public.queue_cron_token_ok(text) from public, anon, authenticated;
grant execute on function public.queue_cron_token_ok(text) to service_role;

-- Waits up to 300 seconds, the route's maxDuration, so the run isn't cut off by pg_net giving up.
select cron.schedule(
  'process-queues',
  '*/10 * * * *',
  $job$
    select net.http_get(
      url := site.decrypted_secret || '/api/cron/queue',
      headers := jsonb_build_object('Authorization', 'Bearer ' || token.decrypted_secret),
      timeout_milliseconds := 300000
    )
    from vault.decrypted_secrets site, vault.decrypted_secrets token
    where site.name = 'queue_cron_url' and token.name = 'queue_cron_token';
  $job$
);
