-- When progress_percent was last read from TalentLMS. Shown on the organisation report.
alter table public.enrolments add column if not exists progress_synced_at timestamptz;
