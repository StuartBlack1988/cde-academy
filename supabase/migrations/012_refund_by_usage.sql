-- Refunds are worked out from use: what the student paid, less a non-refundable admin fee
-- and the extension price for each month (or part month) since they first opened the course.

alter table public.courses
  add column refund_admin_fee_cents integer not null default 0 check (refund_admin_fee_cents >= 0);

-- Set the first time the student opens the course in TalentLMS; usage is counted from here.
alter table public.enrolments
  add column first_opened_at timestamptz;

-- The calculation shown to the student when they asked, kept for the admin reviewing it.
alter table public.refund_requests
  add column quote jsonb not null default '{}'::jsonb;
