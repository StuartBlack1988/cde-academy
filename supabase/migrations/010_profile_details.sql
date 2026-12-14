-- Profile page: professional registration numbers, email changes confirmed by link,
-- organisation VAT details and the admins' system notification email.

-- Registration numbers are personal data, so they are encrypted like names and emails.
alter table public.profiles
  add column hpcsa_number_ciphertext text,
  add column nursing_number_ciphertext text,
  -- A requested email change waits here until the link sent to the new address is used.
  add column pending_email_ciphertext text,
  add column pending_email_hash text,
  add column pending_email_token_hash text unique,
  add column pending_email_expires_at timestamptz;

alter table public.organisations
  add column vat_registered boolean not null default false,
  add column vat_number text,
  add constraint organisations_vat_number_length check (vat_number is null or char_length(vat_number) <= 30);

-- Where system notifications (sync failures and recoveries) go. Empty means every admin.
alter table public.platform_settings
  add column notification_email_ciphertext text;
