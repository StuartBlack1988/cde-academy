// The rules of the nightly TalentLMS sync and the sync run log, kept free of database
// and network calls so they can be unit-tested (tests/lms-sync.test.ts).

export const TALENT_SYNC_JOB = "talentlms_sync";

export const jobLabels: Record<string, string> = { [TALENT_SYNC_JOB]: "TalentLMS Sync" };

/** A run still "running" after this long was stopped by the platform (e.g. a Vercel timeout). */
export const STALE_RUN_MS = 15 * 60 * 1000;

export type RosterEntry = {
  userId: string;
  name: string;
  percent: number;
  completedAt: string | null;
  enrolledAt: string | null;
  timeSpentSeconds: number | null;
};

export type LocalEnrolment = {
  id: string;
  talentlmsUserId: string | null;
  lmsAccess: "open" | "revoked";
  completedAt: string | null;
  progressPercent: number;
  lmsStatus: "enrolled" | "missing" | "removed" | null;
  lmsEnrolledAt: string | null;
  lmsTimeSpentSeconds: number | null;
};

export type EnrolmentChanges = {
  progress_percent?: number;
  completed_at?: string;
  lms_status?: "enrolled" | "removed";
  lms_enrolled_at?: string | null;
  lms_time_spent_seconds?: number | null;
};

export type SyncAction =
  /** Write what TalentLMS reports. `completedNow` asks the caller to re-check access. */
  | { kind: "update"; enrolmentId: string; changes: EnrolmentChanges; completedNow: boolean }
  /** Open here, missing from the TalentLMS course: put the learner back. */
  | { kind: "reenrol"; enrolmentId: string; talentlmsUserId: string }
  /** Access ended here, still on the TalentLMS course: finish the removal. */
  | { kind: "remove"; enrolmentId: string; talentlmsUserId: string }
  /** On the TalentLMS course with no enrolment here: report, never enrol. */
  | { kind: "flag"; talentlmsUserId: string; name: string };

export type SyncPlan = {
  actions: SyncAction[];
  /** Enrolments that TalentLMS reported on, to stamp with progress_synced_at. */
  seen: string[];
};

/** Turns TalentLMS's course user list into learners. Instructors and admins are skipped. */
export function parseRoster(users: Record<string, unknown>[]): RosterEntry[] {
  return users
    .filter((user) => String(user.role ?? "learner").toLowerCase() === "learner" && user.id !== undefined && user.id !== null)
    .map((user) => {
      const percent = Number.parseFloat(String(user.completion_percentage ?? "0"));
      const seconds = Number(user.total_time_seconds);
      return {
        userId: String(user.id),
        name: String(user.name ?? "").trim(),
        percent: Number.isFinite(percent) ? Math.max(0, Math.min(100, Math.round(percent))) : 0,
        completedAt: unixToIso(user.completed_on_timestamp),
        enrolledAt: unixToIso(user.enrolled_on_timestamp),
        timeSpentSeconds: Number.isFinite(seconds) && String(user.total_time_seconds ?? "") !== "" ? Math.max(0, Math.round(seconds)) : null,
      };
    });
}

function unixToIso(value: unknown): string | null {
  const seconds = Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(seconds) || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString();
}

function sameInstant(a: string | null, b: string | null): boolean {
  if (!a || !b) return a === b;
  return new Date(a).getTime() === new Date(b).getTime();
}

/**
 * Compares one course's enrolments here with its TalentLMS roster. This app decides who
 * has access; TalentLMS is the source of progress. Enrolments still waiting for a
 * TalentLMS user (no talentlmsUserId) are left to the queue's retry. A person can have an ended
 * enrolment and an open one on the same course (a refunded course bought again); the open one
 * owns the TalentLMS enrolment, so the ended one never removes it.
 */
export function planSync(local: LocalEnrolment[], roster: RosterEntry[], now: Date): SyncPlan {
  const remote = new Map(roster.map((entry) => [entry.userId, entry]));
  const openUsers = new Set(local.filter((row) => row.talentlmsUserId && row.lmsAccess === "open").map((row) => row.talentlmsUserId as string));
  const known = new Set<string>();
  const actions: SyncAction[] = [];
  const seen: string[] = [];

  for (const row of local) {
    if (!row.talentlmsUserId) continue;
    known.add(row.talentlmsUserId);
    const entry = remote.get(row.talentlmsUserId);

    if (row.lmsAccess === "open") {
      if (!entry) {
        actions.push({ kind: "reenrol", enrolmentId: row.id, talentlmsUserId: row.talentlmsUserId });
        continue;
      }
      seen.push(row.id);
      const changes: EnrolmentChanges = {};
      if (entry.percent !== row.progressPercent) changes.progress_percent = entry.percent;
      const remoteDone = entry.percent >= 100 || Boolean(entry.completedAt);
      if (remoteDone && !row.completedAt) changes.completed_at = entry.completedAt ?? now.toISOString();
      if (row.lmsStatus !== "enrolled") changes.lms_status = "enrolled";
      if (!sameInstant(entry.enrolledAt, row.lmsEnrolledAt)) changes.lms_enrolled_at = entry.enrolledAt;
      if (entry.timeSpentSeconds !== row.lmsTimeSpentSeconds) changes.lms_time_spent_seconds = entry.timeSpentSeconds;
      if (Object.keys(changes).length > 0) {
        actions.push({ kind: "update", enrolmentId: row.id, changes, completedNow: Boolean(changes.completed_at) });
      }
      continue;
    }

    // Access has ended here.
    if (entry && !openUsers.has(row.talentlmsUserId)) {
      actions.push({ kind: "remove", enrolmentId: row.id, talentlmsUserId: row.talentlmsUserId });
    } else if (row.lmsStatus !== "removed") {
      actions.push({ kind: "update", enrolmentId: row.id, changes: { lms_status: "removed" }, completedNow: false });
    }
  }

  for (const entry of roster) {
    if (!known.has(entry.userId)) actions.push({ kind: "flag", talentlmsUserId: entry.userId, name: entry.name });
  }
  return { actions, seen };
}

export type RunStatus = "success" | "partial" | "failed";

/**
 * Success: nothing failed. Partial: the run finished but some items failed.
 * Failed: the run could not finish, or every course failed (e.g. TalentLMS refused the key).
 */
export function runStatus(input: { fatal: boolean; failedItems: number; courses: number; coursesFailed: number }): RunStatus {
  if (input.fatal) return "failed";
  if (input.courses > 0 && input.coursesFailed >= input.courses) return "failed";
  return input.failedItems > 0 ? "partial" : "success";
}

/** Statuses that email the admins. */
export function needsAlert(status: string): boolean {
  return status === "failed" || status === "partial" || status === "missed";
}

/** A success after any of these on the same day sends a "recovered" email. */
export function isRecovery(previous: string | null, current: string): boolean {
  return current === "success" && previous !== null && previous !== "success";
}

export function isStale(status: string, startedAt: string, now: Date): boolean {
  return status === "running" && now.getTime() - new Date(startedAt).getTime() > STALE_RUN_MS;
}

/** The calendar date in South Africa (SAST, UTC+2, no daylight saving) as YYYY-MM-DD. */
export function sastDate(now: Date): string {
  return new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/**
 * The last `days` days of a job, newest first: every run of each day (newest first, as
 * given), and a "missed" placeholder for each past day with no run at all. Days before
 * the job's first run and today (still due) are not filled.
 */
export function fillMissedDays<T extends { run_date: string }>(
  rows: T[],
  input: { today: string; days: number; firstRunDate: string | null },
): (T | { run_date: string; status: "missed"; placeholder: true })[] {
  const byDate = new Map<string, T[]>();
  for (const row of rows) byDate.set(row.run_date, [...(byDate.get(row.run_date) ?? []), row]);
  const out: (T | { run_date: string; status: "missed"; placeholder: true })[] = [];
  for (let offset = 0; offset < input.days; offset++) {
    const date = addDays(input.today, -offset);
    const dayRows = byDate.get(date);
    if (dayRows) out.push(...dayRows);
    else if (offset > 0 && input.firstRunDate && date >= input.firstRunDate) {
      out.push({ run_date: date, status: "missed", placeholder: true });
    }
  }
  return out;
}

/** How one course went in a sync run, kept on the run so its details can list every course. */
export type CourseResult = {
  courseId: string;
  title: string;
  status: "success" | "partial" | "failed";
  /** Enrolments compared with TalentLMS. */
  checked: number;
  failed: number;
  /** Why the course failed or the first item that failed, in words an admin can act on. */
  error: string | null;
};

/** A course's status from what happened to it: unreadable is failed, some item failures partial. */
export function courseStatus(input: { fetchFailed: boolean; failedItems: number }): CourseResult["status"] {
  if (input.fetchFailed) return "failed";
  return input.failedItems > 0 ? "partial" : "success";
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`;
}
