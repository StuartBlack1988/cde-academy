-- Extending course access that has already ended costs the monthly extension price plus this
-- admin fee (once per learner); access then restarts from today. 0 means no extra charge.
alter table public.platform_settings
  add column lapsed_extension_fee_cents integer not null default 0
    check (lapsed_extension_fee_cents = 0 or lapsed_extension_fee_cents >= 500);

comment on column public.platform_settings.lapsed_extension_fee_cents is
  'Admin fee added once per learner when course access that has already ended is extended, on top of the monthly extension price. Not refundable.';
