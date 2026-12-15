-- POPIA audit L1: the free-text answer to "How did you hear about us?" is encrypted like every
-- other personal field. The app encrypts it (lib/crypto.ts); a value written before this
-- migration is still plain text and is read as it is until scripts/rotate-field-key.ts
-- re-encrypts it. The 200-character limit is checked by the app, since ciphertext is longer.
alter table public.profiles drop constraint if exists profiles_referral_detail_check;
alter table public.profiles rename column referral_detail to referral_detail_ciphertext;

-- POPIA audit L6: the test and demo scripts refuse to run against a database marked live.
-- Set it at launch: update public.platform_settings set site_live = true where id = 1;
alter table public.platform_settings
  add column site_live boolean not null default false;
