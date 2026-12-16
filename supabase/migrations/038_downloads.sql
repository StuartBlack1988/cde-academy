-- Digital downloads: PDFs sold through the cart, each buyer getting their own watermarked copy,
-- kept for life in their Library (docs/plans/phase-2-downloads.md).

-- A download's details live on its product (a course keeps its details on courses).
alter table public.products
  add column slug text unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  add column title text,
  add column summary text,
  add column description text,
  -- The original PDF in the private downloads bucket; never sent to anyone.
  add column file_path text,
  add column file_bytes bigint check (file_bytes > 0),
  add column page_count integer check (page_count > 0),
  -- Preview pages: blurred in the public bucket, clear in the private one, numbered 1..n.
  add column preview_count integer not null default 0 check (preview_count between 0 and 10),
  -- An optional cover image in the public bucket.
  add column cover_path text,
  add column updated_at timestamptz not null default now(),
  add constraint products_download_details check (kind <> 'download' or (slug is not null and title is not null)),
  -- A download can only be on sale once its PDF is uploaded.
  add constraint products_download_file check (kind <> 'download' or not active or file_path is not null);

insert into public.product_categories (kind, name, slug, sort) values
  ('download', 'Consumer material', 'consumer-material', 1),
  ('download', 'Nutritional information', 'nutritional-information', 2)
on conflict (slug) do nothing;

-- A download purchase has no course.
alter table public.orders alter column course_id drop not null;
alter table public.orders add constraint orders_course_unless_download check (course_id is not null or type = 'download_purchase');

create unique index cart_download_once on public.cart_items (user_id, product_id) where line_type = 'download';

-- What a person owns: one row per bought download, made when its order is provisioned.
create table public.entitlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  product_id uuid not null references public.products (id),
  order_id uuid not null unique references public.orders (id),
  granted_at timestamptz not null default now(),
  -- The buyer's watermarked copy in the private downloads bucket, once made.
  licensed_path text,
  licensed_at timestamptz,
  -- Decides refunds: not refundable once downloaded.
  first_downloaded_at timestamptz,
  download_count integer not null default 0,
  -- Set when the admins were told this copy passed the soft download limit.
  limit_notified_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text check (revoke_reason in ('refunded', 'account_deleted', 'admin')),
  check ((revoked_at is null) = (revoke_reason is null))
);

-- One live copy of a download per person.
create unique index entitlements_live_once on public.entitlements (user_id, product_id) where revoked_at is null;
create index entitlements_product_idx on public.entitlements (product_id);

-- Each download of a licensed copy: for the soft limit and refund questions. ip_hash is an HMAC.
create table public.download_events (
  id bigint generated always as identity primary key,
  entitlement_id uuid not null references public.entitlements (id) on delete cascade,
  at timestamptz not null default now(),
  ip_hash text
);

create index download_events_entitlement_idx on public.download_events (entitlement_id, at);
create index download_events_at_idx on public.download_events (at);

-- The digital content licence accepted for a checkout that includes a download.
alter table public.checkouts
  add column licence_version text,
  add column licence_accepted_at timestamptz,
  add constraint checkouts_licence_pair check ((licence_version is null) = (licence_accepted_at is null));

alter table public.entitlements enable row level security;
alter table public.download_events enable row level security;

create policy entitlements_own on public.entitlements
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

create policy download_events_own on public.download_events
  for select to authenticated using (
    public.is_admin()
    or exists (select 1 from public.entitlements e where e.id = download_events.entitlement_id and e.user_id = auth.uid())
  );

-- Files. The private bucket has no storage policies, so only the service role reaches it; the
-- public one serves blurred previews and covers to anyone.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('downloads', 'downloads', false, 52428800, array['application/pdf', 'image/jpeg']),
  ('download-previews', 'download-previews', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
