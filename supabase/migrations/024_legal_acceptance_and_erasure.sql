-- POPIA: record which Terms and Privacy notice each person accepted, and erase a deleted
-- account's details at TalentLMS, retrying until it succeeds.

alter table public.profiles
  -- The versions (lib/legal.ts) and times the person ticked "I accept". Null means never: they are
  -- asked in the portals before they carry on.
  add column terms_version text,
  add column terms_accepted_at timestamptz,
  add column privacy_version text,
  add column privacy_accepted_at timestamptz,
  -- Set when the account is deleted; cleared once the TalentLMS user has been anonymised.
  add column lms_erasure_pending boolean not null default false;

create index profiles_lms_erasure_idx on public.profiles (lms_erasure_pending) where lms_erasure_pending;
