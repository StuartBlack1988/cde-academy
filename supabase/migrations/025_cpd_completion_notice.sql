-- CPD credits: learners are emailed their completion details once, and admins list completions
-- by date for the weekly HPCSA submission.

alter table public.enrolments
  -- When the "course completed" email with the learner's CPD details was sent. Null: not yet.
  add column completion_notified_at timestamptz;

create index if not exists enrolments_completed_idx on public.enrolments (completed_at) where completed_at is not null;
