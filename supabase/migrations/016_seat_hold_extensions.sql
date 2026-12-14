-- Organisations can pay to extend the hold on unused seats.

-- Run on its own: a new enum value can't be used in the same transaction that adds it.
alter type public.order_type add value if not exists 'hold_extension';

alter table public.platform_settings
  add column hold_extension_fee_cents integer not null default 0
    check (hold_extension_fee_cents = 0 or hold_extension_fee_cents >= 500),
  add column hold_extension_months integer not null default 3
    check (hold_extension_months between 1 and 24);

comment on column public.platform_settings.hold_extension_fee_cents is
  'Admin fee an organisation pays (through Payfast) to extend the hold on a seat purchase. 0 extends for free; Payfast''s minimum is R5.';
comment on column public.platform_settings.hold_extension_months is
  'How many months one hold extension adds.';
