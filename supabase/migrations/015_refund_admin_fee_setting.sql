-- The refund admin fee becomes one site-wide setting, changed in the admin profile section,
-- instead of a field on each course.
alter table public.platform_settings
  add column refund_admin_fee_cents integer not null default 0 check (refund_admin_fee_cents >= 0);

-- Carry over the highest fee a course had, so refunds don't suddenly get cheaper.
update public.platform_settings
  set refund_admin_fee_cents = coalesce((select max(refund_admin_fee_cents) from public.courses), 0)
  where id = 1;

comment on column public.courses.refund_admin_fee_cents is
  'No longer used: the fee is platform_settings.refund_admin_fee_cents. Kept so older deployments keep working; drop later.';
