-- A lapsed seat hold is reinstated for its own admin fee, set apart from the extension fee.
alter table public.platform_settings
  add column hold_reinstatement_fee_cents integer not null default 0
    check (hold_reinstatement_fee_cents = 0 or hold_reinstatement_fee_cents >= 500);

-- Start where reinstatements were priced until now: the same as an extension.
update public.platform_settings set hold_reinstatement_fee_cents = hold_extension_fee_cents where id = 1;

comment on column public.platform_settings.hold_reinstatement_fee_cents is
  'Admin fee an organisation pays (through Payfast) to reinstate a seat hold that has lapsed. 0 reinstates for free; Payfast''s minimum is R5.';
