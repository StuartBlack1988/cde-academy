-- CDE Academy schema. Apply in the Supabase SQL editor or via the Supabase CLI.
-- The API uses the service role after it has checked the session. These policies
-- are the backstop if a query is ever made with the signed-in user's key.

create extension if not exists pgcrypto;

create type public.user_role as enum ('admin', 'client', 'student');
create type public.order_type as enum (
  'individual_enrolment',
  'seat_purchase',
  'individual_extension',
  'org_extension'
);
create type public.order_status as enum ('pending', 'paid', 'failed');
create type public.job_status as enum ('pending', 'complete', 'failed');
create type public.seat_status as enum ('invited', 'accepted', 'cancelled', 'lapsed');
create type public.lms_access as enum ('open', 'revoked');
create type public.revoke_reason as enum ('time_ended', 'completed', 'refunded');
create type public.extension_source as enum ('payfast', 'admin');
create type public.refund_status as enum ('requested', 'processing', 'processed', 'declined');

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique,
  name_ciphertext text not null,
  email_ciphertext text not null,
  email_hash text not null unique,
  email_confirmed boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.user_roles (
  user_id uuid not null references public.profiles (id) on delete cascade,
  role public.user_role not null,
  primary key (user_id, role)
);

create table public.organisations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  billing_email_ciphertext text,
  billing_email_hash text,
  xero_contact_id text,
  created_at timestamptz not null default now()
);

create table public.organisation_members (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade
);

create table public.courses (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  summary text not null default '',
  landing jsonb not null default '{}'::jsonb,
  individual_price_cents integer not null check (individual_price_cents >= 0),
  seat_price_cents integer not null check (seat_price_cents >= 0),
  extension_price_cents integer not null check (extension_price_cents >= 0),
  access_months integer not null check (access_months > 0),
  refund_percent integer not null default 0 check (refund_percent >= 0 and refund_percent <= 100),
  talentlms_course_id text not null default '',
  cpd_points integer not null default 0,
  published boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.platform_settings (
  id integer primary key default 1 check (id = 1),
  seat_hold_months integer not null default 12 check (seat_hold_months > 0),
  xero_clearing_account_code text not null default ''
);

insert into public.platform_settings (id) values (1);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  payer_user_id uuid not null references public.profiles (id),
  organisation_id uuid references public.organisations (id),
  course_id uuid not null references public.courses (id),
  type public.order_type not null,
  quantity integer not null check (quantity > 0),
  unit_amount_cents integer not null check (unit_amount_cents >= 0),
  amount_cents integer not null check (amount_cents >= 0),
  refund_percent integer not null,
  access_months integer,
  status public.order_status not null default 'pending',
  pf_payment_id text unique,
  xero_invoice_id text,
  provision_status public.job_status not null default 'pending',
  invoice_status public.job_status not null default 'pending',
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index orders_payer_idx on public.orders (payer_user_id);
create index orders_org_idx on public.orders (organisation_id);
create index orders_status_idx on public.orders (status, provision_status, invoice_status);

create table public.seat_pools (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id),
  course_id uuid not null references public.courses (id),
  order_id uuid not null references public.orders (id),
  seats_purchased integer not null check (seats_purchased > 0),
  seats_left integer not null check (seats_left >= 0),
  access_months integer not null,
  hold_until timestamptz not null,
  created_at timestamptz not null default now()
);

create index seat_pools_org_idx on public.seat_pools (organisation_id, course_id);

create table public.seat_assignments (
  id uuid primary key default gen_random_uuid(),
  seat_pool_id uuid not null references public.seat_pools (id) on delete cascade,
  course_id uuid not null references public.courses (id),
  email_ciphertext text not null,
  email_hash text not null,
  name_ciphertext text not null,
  token_hash text unique,
  status public.seat_status not null default 'invited',
  user_id uuid references public.profiles (id),
  invited_at timestamptz not null default now(),
  accepted_at timestamptz
);

create unique index seat_one_open_invite
  on public.seat_assignments (email_hash, course_id)
  where status = 'invited';
create index seat_assignments_pool_idx on public.seat_assignments (seat_pool_id);

create table public.enrolments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id),
  course_id uuid not null references public.courses (id),
  organisation_id uuid references public.organisations (id),
  order_id uuid references public.orders (id),
  source text not null check (source in ('individual', 'org_seat')),
  access_starts_at timestamptz not null,
  access_ends_at timestamptz not null,
  completed_at timestamptz,
  talentlms_user_id text,
  progress_percent integer not null default 0,
  lms_access public.lms_access not null default 'open',
  revoke_reason public.revoke_reason,
  unique (user_id, course_id)
);

create index enrolments_user_idx on public.enrolments (user_id);
create index enrolments_org_idx on public.enrolments (organisation_id);
create index enrolments_open_idx on public.enrolments (lms_access);

create table public.enrolment_extensions (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null references public.enrolments (id) on delete cascade,
  months integer not null check (months > 0),
  source public.extension_source not null,
  order_id uuid references public.orders (id),
  actor_id uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.refund_requests (
  id uuid primary key default gen_random_uuid(),
  payer_user_id uuid not null references public.profiles (id),
  enrolment_id uuid not null unique references public.enrolments (id),
  amount_cents integer not null check (amount_cents >= 0),
  status public.refund_status not null default 'requested',
  payfast_refund_ids jsonb not null default '[]'::jsonb,
  xero_credit_note_id text,
  credit_status public.job_status not null default 'pending',
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index refund_requests_status_idx on public.refund_requests (status);

create table public.xero_connections (
  id integer primary key default 1 check (id = 1),
  refresh_token_ciphertext text not null,
  tenant_id text not null,
  pays_tax boolean not null default false,
  sales_tax_type text,
  tax_rates jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = 'admin'
  );
$$;

create or replace function public.my_org()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select organisation_id from public.organisation_members where user_id = auth.uid();
$$;

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.organisations enable row level security;
alter table public.organisation_members enable row level security;
alter table public.courses enable row level security;
alter table public.platform_settings enable row level security;
alter table public.orders enable row level security;
alter table public.seat_pools enable row level security;
alter table public.seat_assignments enable row level security;
alter table public.enrolments enable row level security;
alter table public.enrolment_extensions enable row level security;
alter table public.refund_requests enable row level security;
alter table public.xero_connections enable row level security;
alter table public.audit_log enable row level security;

create policy profiles_self on public.profiles
  for select to authenticated using (id = auth.uid() or public.is_admin());

create policy roles_self on public.user_roles
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

create policy orgs_member on public.organisations
  for select to authenticated using (id = public.my_org() or public.is_admin());

create policy members_self on public.organisation_members
  for select to authenticated using (organisation_id = public.my_org() or public.is_admin());

create policy courses_public_read on public.courses
  for select to anon, authenticated using (published = true or public.is_admin());

create policy settings_admin on public.platform_settings
  for select to authenticated using (public.is_admin());

create policy orders_scope on public.orders
  for select to authenticated using (
    payer_user_id = auth.uid()
    or organisation_id = public.my_org()
    or public.is_admin()
  );

create policy pools_scope on public.seat_pools
  for select to authenticated using (organisation_id = public.my_org() or public.is_admin());

create policy seats_scope on public.seat_assignments
  for select to authenticated using (
    user_id = auth.uid()
    or exists (
      select 1 from public.seat_pools p
      where p.id = seat_pool_id and (p.organisation_id = public.my_org() or public.is_admin())
    )
  );

create policy enrolments_scope on public.enrolments
  for select to authenticated using (
    user_id = auth.uid()
    or organisation_id = public.my_org()
    or public.is_admin()
  );

create policy extensions_scope on public.enrolment_extensions
  for select to authenticated using (
    public.is_admin()
    or exists (
      select 1 from public.enrolments e
      where e.id = enrolment_id
        and (e.user_id = auth.uid() or e.organisation_id = public.my_org())
    )
  );

create policy refunds_scope on public.refund_requests
  for select to authenticated using (payer_user_id = auth.uid() or public.is_admin());

-- No browser policies on xero_connections or audit_log. Service role only.

insert into public.courses (
  slug, title, summary, landing,
  individual_price_cents, seat_price_cents, extension_price_cents,
  access_months, refund_percent, cpd_points, published
) values (
  'foundation-course',
  'CDE Academy Foundation Course in Diabetes Care for Health Professionals',
  'A self-paced online course for registered health professionals. Sixteen modules move from core concepts through treatment, emergencies, and day-to-day diabetes care.',
  jsonb_build_object(
    'overview', 'This online course is practical training in diabetes care and the conditions that travel with it. Modules mix short assessments, cases, and teaching from clinicians who work in diabetes every day. You finish with a summative assessment.',
    'accreditation', 'Accredited for 30 Continuing Education Units (1 CEU per hour). University of Pretoria, Faculty of Health Sciences activity MDB005/024/01/2022.',
    'modules', jsonb_build_array(
      jsonb_build_object('title', 'Introduction to the Foundation Course', 'presenter', 'Dr David Segal'),
      jsonb_build_object('title', '25 Cs – Core Concepts in Diabetes', 'presenter', 'Michael Brown'),
      jsonb_build_object('title', 'Pathophysiology of DM and Cardiovascular Disease Risk', 'presenter', 'Dr David Segal'),
      jsonb_build_object('title', 'Diabetes Education and Coaching', 'presenter', 'Mandy Bernstein'),
      jsonb_build_object('title', 'Lifestyle Management – Medical Nutritional Therapy', 'presenter', 'Liana Grobbelaar'),
      jsonb_build_object('title', 'Lifestyle Management – Movement, Activity and Exercise', 'presenter', 'Andrew Heilbrunn'),
      jsonb_build_object('title', 'Pharmacological Management – Oral Agents', 'presenter', 'Dr Stan Landau'),
      jsonb_build_object('title', 'Pharmacological Management – Injectable Agents', 'presenter', 'Dr Stan Landau'),
      jsonb_build_object('title', 'Glycaemic Monitoring', 'presenter', 'Dr Larry Distiller'),
      jsonb_build_object('title', 'Injection Technique in Diabetes', 'presenter', 'Laurie van der Merwe'),
      jsonb_build_object('title', 'Acute Diabetes Emergencies', 'presenter', 'Dr David Segal'),
      jsonb_build_object('title', 'Chronic Microvascular Complications', 'presenter', 'Jay Narainsamy'),
      jsonb_build_object('title', 'Management of Cardiovascular Risks', 'presenter', 'Dr Stan Landau'),
      jsonb_build_object('title', 'Footcare in Diabetes', 'presenter', 'Gerda Van Rensburg'),
      jsonb_build_object('title', 'The Importance of Data', 'presenter', 'Nicola Wilken'),
      jsonb_build_object('title', 'CDE Care', 'presenter', 'Dr Grant Newton')
    ),
    'testimonials', jsonb_build_array(
      jsonb_build_object('quote', 'Outstanding foundation course in diabetes care. A must for any health professional with an interest in diabetes.', 'name', 'Minette Van Ree', 'role', 'Dietician'),
      jsonb_build_object('quote', 'What I learned will be applied. I feel equipped to help bridge the gap between clinician and patient outcome.', 'name', 'Massimo Nunes', 'role', 'Healthcare professional'),
      jsonb_build_object('quote', 'Every health professional who has clients with diabetes should do this course.', 'name', 'Karin Van Heerden', 'role', 'General practitioner')
    )
  ),
  782000,
  782000,
  150000,
  6,
  50,
  30,
  true
);
