-- "How did you hear about us?": the answers admins offer, and each person's answer.

create table public.referral_sources (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 60),
  -- Shows a short "please tell us more" box when chosen, as with Other.
  asks_detail boolean not null default false,
  sort_order integer not null default 0,
  -- Removed answers stay so earlier responses keep their meaning; they are just no longer offered.
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.referral_sources enable row level security;

create policy referral_sources_read on public.referral_sources
  for select to anon, authenticated using (active or public.is_admin());

insert into public.referral_sources (label, asks_detail, sort_order) values
  ('Google', false, 10),
  ('AI suggestion (e.g. ChatGPT)', false, 20),
  ('A friend', false, 30),
  ('A colleague', false, 40),
  ('Other', true, 1000);

alter table public.profiles
  add column referral_source_id uuid references public.referral_sources (id),
  -- The answer's wording when given, in case the option is renamed or removed later.
  add column referral_label text,
  add column referral_detail text check (char_length(referral_detail) <= 200),
  -- Set when the person answers or skips, so the question is only asked once.
  add column referral_answered_at timestamptz;

create index profiles_referral_idx on public.profiles (referral_source_id);
