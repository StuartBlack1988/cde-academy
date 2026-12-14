-- Every sync run gets its own crud_runs row. 008 kept one row per job per day and
-- reused it for that day's retries, which overwrote the earlier run's result.
--
-- attempts now numbers the run within its day (1 for the first run that day, 2 for
-- the next, ...). course_results lists every course the run looked at and how it went.

alter table public.crud_runs drop constraint if exists crud_runs_job_run_date_key;

alter table public.crud_runs
  add column if not exists course_results jsonb not null default '[]'::jsonb;

drop index if exists public.crud_runs_recent_idx;
create index crud_runs_recent_idx on public.crud_runs (job, started_at desc);

-- Which course a failure belongs to, so the run details can group failures by course.
alter table public.crud_run_items
  add column if not exists course_id uuid references public.courses (id) on delete set null;

-- Starts a new run row for a job. Raises if a run of that job is still going and
-- started less than p_stale_seconds ago; an older one is marked as timed out first.
-- previous_status is the status of the job's previous run that day (null for the
-- day's first run), so a success after a failure can tell the admins it recovered.
create or replace function public.crud_run_start(p_job text, p_run_date date, p_trigger text, p_stale_seconds integer)
returns table (run_id uuid, attempt integer, previous_status text)
language plpgsql
set search_path = public
as $$
declare
  prior text;
  day_runs integer;
begin
  -- One start at a time per job, so two clicks cannot both start a run.
  perform pg_advisory_xact_lock(hashtext('crud_run_start:' || p_job));

  if exists (
    select 1 from public.crud_runs r
    where r.job = p_job and r.status = 'running'
      and r.started_at >= now() - make_interval(secs => p_stale_seconds)
  ) then
    raise exception 'This job is already running.';
  end if;

  update public.crud_runs r
  set status = 'failed',
      finished_at = now(),
      error = 'Timed out: the run stopped before it finished (most likely the hosting time limit).'
  where r.job = p_job and r.status = 'running';

  select r.status into prior
  from public.crud_runs r
  where r.job = p_job and r.run_date = p_run_date and r.status <> 'missed'
  order by r.started_at desc
  limit 1;

  select count(*) into day_runs
  from public.crud_runs r
  where r.job = p_job and r.run_date = p_run_date and r.status <> 'missed';

  insert into public.crud_runs (job, run_date, status, trigger, attempts)
  values (p_job, p_run_date, 'running', p_trigger, day_runs + 1)
  returning id, attempts into run_id, attempt;

  previous_status := prior;
  return next;
end;
$$;

revoke execute on function public.crud_run_start(text, date, text, integer) from public, anon, authenticated;
grant execute on function public.crud_run_start(text, date, text, integer) to service_role;
