-- Each course's default number of extra months: what an admin's free extension adds and
-- the length preselected when a learner or organisation buys an extension.
alter table public.courses
  add column additional_months integer not null default 1
    check (additional_months between 1 and 24);

-- Courses that existed before this keep the 3 free months admins used to give.
update public.courses set additional_months = 3;
