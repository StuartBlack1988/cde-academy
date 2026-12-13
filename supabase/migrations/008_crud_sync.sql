-- Nightly TalentLMS sync. What it pulls onto enrolments, the TalentLMS learners it
-- finds with no enrolment here, and a log of every run that the admin CRUD tab shows:
-- one row per job per day (SAST), however often that day's run is retried.

-- What TalentLMS reported for the enrolment in the latest sync.
--   enrolled: on the TalentLMS course.
--   missing:  open here but not on the TalentLMS course, and re-enrolling failed.
--   removed:  access ended here and the learner is off the TalentLMS course.
alter table public.enrolments
  add column if not exists lms_status text check (lms_status in ('enrolled', 'missing', 'removed')),
  add column if not exists lms_enrolled_at timestamptz,
  add column if not exists lms_time_spent_seconds integer;

create table public.crud_runs (
  id uuid primary key default gen_random_uuid(),
  job text not null,
  run_date date not null,
  status text not null check (status in ('running', 'success', 'partial', 'failed', 'missed')),
  trigger text not null check (trigger in ('cron', 'manual', 'monitor')),
  attempts integer not null default 1,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  checked integer not null default 0,
  created integer not null default 0,
  updated integer not null default 0,
  deleted integer not null default 0,
  flagged integer not null default 0,
  failed_items integer not null default 0,
  error text,
  alerted_at timestamptz,
  alert_error text,
  unique (job, run_date)
);

create index crud_runs_recent_idx on public.crud_runs (job, run_date desc);

-- The failures behind a partial or failed run, per attempt.
create table public.crud_run_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.crud_runs (id) on delete cascade,
  attempt integer not null,
  entity text not null,
  entity_id text,
  action text not null,
  message text not null,
  created_at timestamptz not null default now()
);

create index crud_run_items_run_idx on public.crud_run_items (run_id, attempt);

-- Learners on a TalentLMS course with no enrolment here. Never turned into enrolments
-- automatically: access is paid for here. Resolved when a later sync no longer sees them.
create table public.lms_drift (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  talentlms_user_id text not null,
  name_ciphertext text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (course_id, talentlms_user_id)
);

alter table public.crud_runs enable row level security;
alter table public.crud_run_items enable row level security;
alter table public.lms_drift enable row level security;

create policy crud_runs_admin on public.crud_runs
  for select to authenticated using (public.is_admin());

create policy crud_run_items_admin on public.crud_run_items
  for select to authenticated using (public.is_admin());

create policy lms_drift_admin on public.lms_drift
  for select to authenticated using (public.is_admin());

-- Starts (or restarts) the day's run for a job. Raises if that run is already going and
-- started less than p_stale_seconds ago. Returns the previous status so a successful
-- retry after a failure can tell the admins it recovered.
create function public.crud_run_start(p_job text, p_run_date date, p_trigger text, p_stale_seconds integer)
returns table (run_id uuid, attempt integer, previous_status text)
language plpgsql
set search_path = public
as $$
declare
  prior text;
begin
  select r.status into prior
  from public.crud_runs r
  where r.job = p_job and r.run_date = p_run_date
  for update;

  if not found then
    insert into public.crud_runs (job, run_date, status, trigger)
    values (p_job, p_run_date, 'running', p_trigger)
    on conflict (job, run_date) do nothing
    returning id, attempts into run_id, attempt;
    if run_id is null then
      raise exception 'This job is already running.';
    end if;
    previous_status := null;
    return next;
    return;
  end if;

  update public.crud_runs r
  set status = 'running',
      trigger = p_trigger,
      attempts = r.attempts + 1,
      started_at = now(),
      finished_at = null,
      checked = 0,
      created = 0,
      updated = 0,
      deleted = 0,
      flagged = 0,
      failed_items = 0,
      error = null,
      alerted_at = null,
      alert_error = null
  where r.job = p_job
    and r.run_date = p_run_date
    and (r.status <> 'running' or r.started_at < now() - make_interval(secs => p_stale_seconds))
  returning r.id, r.attempts into run_id, attempt;

  if run_id is null then
    raise exception 'This job is already running.';
  end if;
  previous_status := prior;
  return next;
end;
$$;

-- 002 grants execute on new functions to anon and authenticated by default.
revoke execute on function public.crud_run_start(text, date, text, integer) from public, anon, authenticated;
grant execute on function public.crud_run_start(text, date, text, integer) to service_role;
