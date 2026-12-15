-- Which roles need two-step sign-in (an authenticator app code) before they apply. Admins only, as
-- before, unless an admin changes it on their profile (Admin → Authentication).

alter table public.platform_settings
  add column mfa_roles public.user_role[] not null default '{admin}';
