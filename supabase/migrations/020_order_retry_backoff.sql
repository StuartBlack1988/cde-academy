-- The background worker retries a failed order step with a growing wait and stops after a
-- set number of failures (lib/retry.ts), instead of retrying every pass forever. An admin
-- starts a stopped step again from the Billing tab, which resets its count.

alter table public.orders
  add column provision_failures integer not null default 0 check (provision_failures >= 0),
  add column provision_retry_at timestamptz,
  add column invoice_failures integer not null default 0 check (invoice_failures >= 0),
  add column invoice_retry_at timestamptz;

comment on column public.orders.provision_failures is 'Failed provisioning tries since the last success or admin retry.';
comment on column public.orders.provision_retry_at is 'Provisioning is not tried again before this time.';
comment on column public.orders.invoice_failures is 'Failed invoicing tries since the last success or admin retry.';
comment on column public.orders.invoice_retry_at is 'Invoicing is not tried again before this time.';
