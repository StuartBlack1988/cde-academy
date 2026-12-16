-- A refunded course can be bought again: the refunded enrolment stays as it is (its refund request
-- and credit note belong to it) and the new purchase makes a new enrolment. So a person has at most
-- one enrolment per course that isn't refunded, in place of one per course.
alter table public.enrolments drop constraint enrolments_user_id_course_id_key;
create unique index enrolments_one_live_per_course
  on public.enrolments (user_id, course_id)
  where revoke_reason is distinct from 'refunded';

-- Students can't ask for a refund once their progress on the course is above this percentage
-- (profile → Admin → Refunds). 100 means only a completed course can't be refunded.
alter table public.platform_settings
  add column refund_max_progress_percent integer not null default 100
  check (refund_max_progress_percent between 0 and 100);
