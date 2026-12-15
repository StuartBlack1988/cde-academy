-- Feedback a learner gives after completing a course: ratings of the course and of CDE Academy,
-- comments and a testimonial, all optional. One row per completed enrolment, written when the
-- learner submits or skips the prompt, so they are only asked once for each course.
-- Comments and the testimonial are encrypted by the app (lib/crypto.ts), like other free text.

create table public.course_feedback (
  id uuid primary key default gen_random_uuid(),
  enrolment_id uuid not null unique references public.enrolments (id) on delete cascade,
  user_id uuid not null references public.profiles (id),
  course_id uuid not null references public.courses (id),
  -- True when they skipped the prompt (or submitted it empty).
  skipped boolean not null default false,
  course_rating smallint check (course_rating between 1 and 5),
  academy_rating smallint check (academy_rating between 1 and 5),
  course_comment_ciphertext text,
  academy_comment_ciphertext text,
  testimonial_ciphertext text,
  -- They agreed that CDE Academy may publish the testimonial with their name (POPIA s 11).
  testimonial_consent boolean not null default false,
  created_at timestamptz not null default now()
);

create index course_feedback_created_idx on public.course_feedback (created_at);
create index course_feedback_user_idx on public.course_feedback (user_id);

alter table public.course_feedback enable row level security;

create policy course_feedback_read on public.course_feedback
  for select to authenticated using (user_id = auth.uid() or public.is_admin());
