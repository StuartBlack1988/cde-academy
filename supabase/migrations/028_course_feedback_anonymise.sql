-- When an account is deleted, its course feedback keeps only the star ratings and the course, for the
-- course totals. The links to the person (their profile and their enrolment, which leads to their
-- orders) are cleared, so the ratings are anonymous rather than merely without a name.

alter table public.course_feedback
  alter column enrolment_id drop not null,
  alter column user_id drop not null;
