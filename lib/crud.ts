// Background "CRUD" jobs that pull data in from other systems, and their run log.
// Each job writes one crud_runs row per day (SAST); retries that day update the same
// row. Failures email every admin with a link to the admin portal's CRUD tab.
//
// The rules (what to change, when a run counts as failed) are in lib/lms-sync.ts.

import { decideAccess } from "./access";
import { loadUsers } from "./accounts";
import { extensionOpen, revokeEnrolment, snapshot, withQueueLock, type Enrolment } from "./commerce";
import { decryptString, encryptString } from "./crypto";
import { admin } from "./db";
import { crudFailureEmail, crudRecoveredEmail, type CrudCounts } from "./emails";
import {
  STALE_RUN_MS,
  TALENT_SYNC_JOB,
  fillMissedDays,
  isRecovery,
  isStale,
  jobLabels,
  needsAlert,
  parseRoster,
  planSync,
  runStatus,
  sastDate,
  type LocalEnrolment,
  type SyncAction,
} from "./lms-sync";
import { enrolTalent, removeFromTalentCourse, setTalentUserActive, talentConfigured, talentCourseUsers } from "./talent";

export type CrudTrigger = "cron" | "manual" | "monitor";

export type RunHandle = {
  id: string;
  job: string;
  runDate: string;
  attempt: number;
  previousStatus: string | null;
};

type Counts = { checked: number; created: number; updated: number; deleted: number; flagged: number; failed_items: number };

type CourseRow = { id: string; title: string; talentlms_course_id: string };

// ---- Run log ----

/** Opens (or reopens) today's row for the job. Throws if that run is already going. */
export async function startRun(job: string, trigger: CrudTrigger, now = new Date()): Promise<RunHandle> {
  const runDate = sastDate(now);
  const { data, error } = await admin().rpc("crud_run_start", {
    p_job: job,
    p_run_date: runDate,
    p_trigger: trigger,
    p_stale_seconds: STALE_RUN_MS / 1000,
  });
  if (error) throw new Error(error.message.includes("already running") ? "That job is already running. Try again when it has finished." : `Could not start the run: ${error.message}`);
  const row = (Array.isArray(data) ? data[0] : data) as { run_id: string; attempt: number; previous_status: string | null } | undefined;
  if (!row) throw new Error("Could not start the run");
  return { id: row.run_id, job, runDate, attempt: row.attempt, previousStatus: row.previous_status };
}

async function recordItem(run: RunHandle, item: { entity: string; entityId: string | null; action: string; message: string }) {
  await admin().from("crud_run_items").insert({
    run_id: run.id,
    attempt: run.attempt,
    entity: item.entity,
    entity_id: item.entityId,
    action: item.action,
    message: item.message.slice(0, 1000),
  });
}

async function finishRun(run: RunHandle, status: "success" | "partial" | "failed", counts: Counts, error: string | null) {
  const { error: writeError } = await admin()
    .from("crud_runs")
    .update({ status, finished_at: new Date().toISOString(), error, ...counts })
    .eq("id", run.id);
  if (writeError) console.error("Could not save the CRUD run result", { run: run.id, error: writeError.message });
}

// ---- TalentLMS sync ----

/**
 * Starts today's TalentLMS sync row and then runs the sync. Use `startRun` +
 * `completeTalentSync` separately to answer an admin before the sync finishes.
 */
export async function runTalentSync(trigger: CrudTrigger, origin?: string): Promise<{ runId: string; status: string }> {
  const run = await startRun(TALENT_SYNC_JOB, trigger);
  return completeTalentSync(run, origin);
}

/** Runs the sync for an open run row, records the outcome and emails the admins if needed. Never throws. */
export async function completeTalentSync(run: RunHandle, origin?: string): Promise<{ runId: string; status: string }> {
  const counts: Counts = { checked: 0, created: 0, updated: 0, deleted: 0, flagged: 0, failed_items: 0 };
  let status: "success" | "partial" | "failed" = "failed";
  let reason: string | null = null;
  try {
    if (!talentConfigured()) throw new Error("TalentLMS is not configured: TALENTLMS_DOMAIN and TALENTLMS_API_KEY must both be set.");
    const result = await withQueueLock((renew) => syncAllCourses(run, counts, renew));
    status = runStatus({ fatal: false, failedItems: counts.failed_items, courses: result.courses, coursesFailed: result.coursesFailed });
    if (status === "failed") reason = `Every course failed. First error: ${result.firstError ?? "unknown"}`;
    else if (status === "partial") reason = `${counts.failed_items} of ${counts.checked + counts.failed_items} items failed. First error: ${result.firstError ?? "unknown"}`;
  } catch (error) {
    status = "failed";
    reason = messageOf(error);
    await recordItem(run, { entity: "job", entityId: null, action: "run", message: reason }).catch(() => undefined);
  }
  await finishRun(run, status, counts, reason);
  await notifyAdmins(run.id, origin, run.previousStatus).catch((error) => console.error("CRUD alert failed", error));
  return { runId: run.id, status };
}

async function syncAllCourses(run: RunHandle, counts: Counts, renew: () => Promise<void>) {
  const [{ data: courseRows }, { data: openRows }] = await Promise.all([
    admin().from("courses").select("id, title, talentlms_course_id"),
    admin().from("enrolments").select("course_id").eq("lms_access", "open"),
  ]);
  const withOpen = new Set((openRows ?? []).map((row) => row.course_id as string));
  const courses = ((courseRows ?? []) as CourseRow[]).filter((course) => course.talentlms_course_id || withOpen.has(course.id));
  let coursesFailed = 0;
  let firstError: string | null = null;
  const fail = async (item: { entity: string; entityId: string | null; action: string; message: string }) => {
    counts.failed_items++;
    firstError ??= item.message;
    await recordItem(run, item);
  };

  for (const course of courses) {
    await renew();
    if (!course.talentlms_course_id) {
      coursesFailed++;
      await fail({ entity: "course", entityId: course.id, action: "fetch", message: `${course.title}: has open enrolments but no TalentLMS course id. Add it on the Courses tab.` });
      continue;
    }
    let roster;
    try {
      roster = parseRoster(await talentCourseUsers(course.talentlms_course_id));
    } catch (error) {
      coursesFailed++;
      await fail({ entity: "course", entityId: course.id, action: "fetch", message: `${course.title}: could not read the course from TalentLMS (${messageOf(error)})` });
      continue;
    }
    const { data } = await admin().from("enrolments").select("*").eq("course_id", course.id).not("talentlms_user_id", "is", null);
    const enrolments = (data ?? []) as Enrolment[];
    const byId = new Map(enrolments.map((row) => [row.id, row]));
    const plan = planSync(enrolments.map(toLocal), roster, new Date());
    counts.checked += enrolments.length;

    const flagged: string[] = [];
    for (const action of plan.actions) {
      try {
        await applyAction(action, course, byId, counts, flagged);
      } catch (error) {
        await fail({
          entity: action.kind === "flag" ? "talentlms_user" : "enrolment",
          entityId: action.kind === "flag" ? action.talentlmsUserId : action.enrolmentId,
          action: action.kind,
          message: `${course.title}: ${actionLabel(action)} failed (${messageOf(error)})`,
        });
      }
    }
    counts.flagged += flagged.length;
    await resolveDrift(course.id, flagged);
    await stampSynced(plan.seen);
  }
  return { courses: courses.length, coursesFailed, firstError };
}

async function applyAction(action: SyncAction, course: CourseRow, byId: Map<string, Enrolment>, counts: Counts, flagged: string[]) {
  switch (action.kind) {
    case "update": {
      const { error } = await admin().from("enrolments").update(action.changes).eq("id", action.enrolmentId);
      if (error) throw new Error(error.message);
      counts.updated++;
      const row = byId.get(action.enrolmentId);
      if (action.completedNow && row) {
        const updated = { ...row, ...action.changes } as Enrolment;
        const decision = decideAccess(snapshot(updated, await extensionOpen(updated)), new Date());
        if (decision === "revoke_completed" || decision === "revoke_time") {
          await revokeEnrolment(updated, decision === "revoke_time" ? "time_ended" : "completed");
          counts.deleted++;
        }
      }
      return;
    }
    case "reenrol": {
      try {
        await enrolTalent(action.talentlmsUserId, course.talentlms_course_id);
        await setTalentUserActive(action.talentlmsUserId, true);
      } catch (error) {
        await admin().from("enrolments").update({ lms_status: "missing" }).eq("id", action.enrolmentId);
        throw error;
      }
      await admin().from("enrolments").update({ lms_status: "enrolled" }).eq("id", action.enrolmentId);
      counts.created++;
      return;
    }
    case "remove": {
      await removeFromTalentCourse(action.talentlmsUserId, course.talentlms_course_id);
      await admin().from("enrolments").update({ lms_status: "removed" }).eq("id", action.enrolmentId);
      const { data: others } = await admin()
        .from("enrolments")
        .select("id")
        .eq("talentlms_user_id", action.talentlmsUserId)
        .eq("lms_access", "open")
        .limit(1);
      if (!others || others.length === 0) await setTalentUserActive(action.talentlmsUserId, false);
      counts.deleted++;
      return;
    }
    case "flag": {
      const { error } = await admin()
        .from("lms_drift")
        .upsert(
          {
            course_id: course.id,
            talentlms_user_id: action.talentlmsUserId,
            name_ciphertext: action.name ? encryptString(action.name) : null,
            last_seen_at: new Date().toISOString(),
            resolved_at: null,
          },
          { onConflict: "course_id,talentlms_user_id" },
        );
      if (error) throw new Error(error.message);
      flagged.push(action.talentlmsUserId);
      return;
    }
  }
}

function actionLabel(action: SyncAction): string {
  switch (action.kind) {
    case "update":
      return "saving progress";
    case "reenrol":
      return `re-enrolling TalentLMS user ${action.talentlmsUserId}`;
    case "remove":
      return `removing TalentLMS user ${action.talentlmsUserId} (access ended)`;
    case "flag":
      return `recording TalentLMS user ${action.talentlmsUserId} with no enrolment`;
  }
}

function toLocal(row: Enrolment): LocalEnrolment {
  return {
    id: row.id,
    talentlmsUserId: row.talentlms_user_id,
    lmsAccess: row.lms_access,
    completedAt: row.completed_at,
    progressPercent: row.progress_percent,
    lmsStatus: row.lms_status,
    lmsEnrolledAt: row.lms_enrolled_at,
    lmsTimeSpentSeconds: row.lms_time_spent_seconds,
  };
}

/** Drift on this course that the sync no longer sees is resolved. */
async function resolveDrift(courseId: string, stillFlagged: string[]) {
  let query = admin().from("lms_drift").update({ resolved_at: new Date().toISOString() }).eq("course_id", courseId).is("resolved_at", null);
  if (stillFlagged.length) query = query.not("talentlms_user_id", "in", `(${stillFlagged.map((id) => `"${id.replaceAll('"', "")}"`).join(",")})`);
  await query;
}

async function stampSynced(ids: string[]) {
  const at = new Date().toISOString();
  for (let index = 0; index < ids.length; index += 200) {
    await admin().from("enrolments").update({ progress_synced_at: at }).in("id", ids.slice(index, index + 200));
  }
}

/** Dry run: what the sync would do per course, without writing anything or logging a run. */
export async function previewTalentSync() {
  if (!talentConfigured()) throw new Error("TalentLMS is not configured");
  const { data: courseRows } = await admin().from("courses").select("id, title, talentlms_course_id").neq("talentlms_course_id", "");
  const out: { course: string; learners?: number; actions?: Record<string, number>; error?: string }[] = [];
  for (const course of (courseRows ?? []) as CourseRow[]) {
    try {
      const roster = parseRoster(await talentCourseUsers(course.talentlms_course_id));
      const { data } = await admin().from("enrolments").select("*").eq("course_id", course.id).not("talentlms_user_id", "is", null);
      const plan = planSync(((data ?? []) as Enrolment[]).map(toLocal), roster, new Date());
      const actions: Record<string, number> = {};
      for (const action of plan.actions) actions[action.kind] = (actions[action.kind] ?? 0) + 1;
      out.push({ course: course.title, learners: roster.length, actions });
    } catch (error) {
      out.push({ course: course.title, error: messageOf(error) });
    }
  }
  return out;
}

// ---- Daily check (from the 03:00 UTC cron) ----

/**
 * Catches what a run cannot report itself: a run Vercel stopped part-way (still
 * "running") and a night the cron never fired. Also retries alerts that could not be sent.
 */
export async function checkCrudHealth(origin?: string, now = new Date()): Promise<void> {
  const job = TALENT_SYNC_JOB;
  const today = sastDate(now);
  const { data: rows } = await admin().from("crud_runs").select("*").eq("job", job).order("run_date", { ascending: false }).limit(10);
  const runs = (rows ?? []) as RunRow[];

  for (const run of runs) {
    if (isStale(run.status, run.started_at, now)) {
      await admin()
        .from("crud_runs")
        .update({ status: "failed", finished_at: now.toISOString(), error: "Timed out: the run stopped before it finished (most likely the hosting time limit)." })
        .eq("id", run.id)
        .eq("status", "running");
    }
  }

  const hasEarlier = runs.some((run) => run.run_date < today);
  if (!runs.some((run) => run.run_date === today) && hasEarlier) {
    await admin()
      .from("crud_runs")
      .upsert(
        {
          job,
          run_date: today,
          status: "missed",
          trigger: "monitor",
          started_at: now.toISOString(),
          finished_at: now.toISOString(),
          error: "No run was recorded for last night. The scheduled job did not start (check Vercel → Cron Jobs).",
        },
        { onConflict: "job,run_date", ignoreDuplicates: true },
      );
  }

  // Today's and yesterday's rows that still need an alert, e.g. one marked timed out above.
  const { data: pending } = await admin()
    .from("crud_runs")
    .select("id, status")
    .eq("job", job)
    .gte("run_date", sastDate(new Date(now.getTime() - 24 * 60 * 60 * 1000)))
    .is("alerted_at", null);
  for (const run of pending ?? []) {
    if (needsAlert(run.status as string)) await notifyAdmins(run.id as string, origin, null);
  }
}

// ---- Alerts ----

type RunRow = {
  id: string;
  job: string;
  run_date: string;
  status: string;
  trigger: string;
  attempts: number;
  started_at: string;
  finished_at: string | null;
  checked: number;
  created: number;
  updated: number;
  deleted: number;
  flagged: number;
  failed_items: number;
  error: string | null;
  alerted_at: string | null;
  alert_error: string | null;
};

function crudUrl(runId: string, origin?: string): string | null {
  const base = (process.env.APP_URL || origin || "").replace(/\/$/, "");
  return base ? `${base}/admin?tab=crud&run=${runId}#run-details` : null;
}

/** Emails every admin about a failed, partial or missed run, or a recovery. Records the outcome on the run. */
async function notifyAdmins(runId: string, origin: string | undefined, previousStatus: string | null): Promise<void> {
  const { data } = await admin().from("crud_runs").select("*").eq("id", runId).maybeSingle();
  const run = data as RunRow | null;
  if (!run || run.alerted_at) return;
  const recovered = isRecovery(previousStatus, run.status);
  if (!needsAlert(run.status) && !recovered) return;

  const jobLabel = jobLabels[run.job] ?? run.job;
  const counts: CrudCounts = {
    checked: run.checked,
    created: run.created,
    updated: run.updated,
    deleted: run.deleted,
    flagged: run.flagged,
    failed: run.failed_items,
  };
  let email;
  if (recovered) {
    email = crudRecoveredEmail({ jobLabel, runDate: run.run_date, attempt: run.attempts, counts, url: crudUrl(run.id, origin) });
  } else {
    const { data: items } = await admin()
      .from("crud_run_items")
      .select("message")
      .eq("run_id", run.id)
      .eq("attempt", run.attempts)
      .order("created_at")
      .limit(6);
    const messages = (items ?? []).map((item) => item.message as string).filter((message) => message !== run.error);
    email = crudFailureEmail({
      jobLabel,
      runDate: run.run_date,
      status: run.status as "failed" | "partial" | "missed",
      reason: run.error ?? "The job did not finish.",
      attempt: run.attempts,
      counts: run.status === "missed" ? undefined : counts,
      items: messages.slice(0, 5),
      moreItems: Math.max(0, run.failed_items - Math.min(5, messages.length)),
      url: crudUrl(run.id, origin),
    });
  }

  const { data: roles } = await admin().from("user_roles").select("user_id").eq("role", "admin");
  const admins = await loadUsers((roles ?? []).map((row) => row.user_id as string));
  const { sendMail } = await import("./mailer");
  const errors: string[] = [];
  let sent = 0;
  for (const person of admins) {
    try {
      await sendMail({ to: person.email, ...email });
      sent++;
    } catch (error) {
      errors.push(messageOf(error));
    }
  }
  if (admins.length === 0) errors.push("There are no admins to email.");
  await admin()
    .from("crud_runs")
    .update({
      alerted_at: sent > 0 ? new Date().toISOString() : null,
      alert_error: errors.length ? `${errors.length} of ${Math.max(admins.length, 1)} alert emails failed: ${errors[0]}` : null,
    })
    .eq("id", run.id);
}

// ---- Admin portal, CRUD tab ----

export type CrudRunView = {
  id: string | null;
  job: string;
  jobLabel: string;
  runDate: string;
  status: string;
  trigger: string | null;
  attempts: number;
  startedAt: string | null;
  durationMs: number | null;
  counts: CrudCounts | null;
  error: string | null;
  alertError: string | null;
  alertedAt: string | null;
};

export type CrudItemView = { entity: string; label: string; action: string; message: string; at: string };

export type DriftView = { id: string; courseTitle: string; talentlmsUserId: string; name: string; firstSeenAt: string; lastSeenAt: string };

const TAB_DAYS = 30;

export async function crudOverview(selectedRunId?: string) {
  const now = new Date();
  const today = sastDate(now);
  const job = TALENT_SYNC_JOB;
  const [{ data: rows }, { data: first }, { data: drift }] = await Promise.all([
    admin().from("crud_runs").select("*").eq("job", job).order("run_date", { ascending: false }).limit(TAB_DAYS),
    admin().from("crud_runs").select("run_date").eq("job", job).order("run_date").limit(1),
    admin().from("lms_drift").select("*").is("resolved_at", null).order("last_seen_at", { ascending: false }).limit(200),
  ]);
  const runs = fillMissedDays((rows ?? []) as RunRow[], {
    today,
    days: TAB_DAYS,
    firstRunDate: (first?.[0]?.run_date as string | undefined) ?? null,
  }).map((row): CrudRunView => {
    if ("placeholder" in row) {
      return {
        id: null,
        job,
        jobLabel: jobLabels[job],
        runDate: row.run_date,
        status: "missed",
        trigger: null,
        attempts: 0,
        startedAt: null,
        durationMs: null,
        counts: null,
        error: "No run was recorded for this day.",
        alertError: null,
        alertedAt: null,
      };
    }
    const stale = isStale(row.status, row.started_at, now);
    return {
      id: row.id,
      job: row.job,
      jobLabel: jobLabels[row.job] ?? row.job,
      runDate: row.run_date,
      status: stale ? "failed" : row.status,
      trigger: row.trigger,
      attempts: row.attempts,
      startedAt: row.status === "missed" ? null : row.started_at,
      durationMs: row.finished_at ? new Date(row.finished_at).getTime() - new Date(row.started_at).getTime() : null,
      counts:
        row.status === "missed"
          ? null
          : { checked: row.checked, created: row.created, updated: row.updated, deleted: row.deleted, flagged: row.flagged, failed: row.failed_items },
      error: stale ? "Timed out: the run stopped before it finished (most likely the hosting time limit)." : row.error,
      alertError: row.alert_error,
      alertedAt: row.alerted_at,
    };
  });

  const selected = runs.find((run) => run.id && run.id === selectedRunId) ?? null;
  let items: CrudItemView[] = [];
  if (selected?.id) {
    const { data } = await admin()
      .from("crud_run_items")
      .select("*")
      .eq("run_id", selected.id)
      .eq("attempt", selected.attempts)
      .order("created_at")
      .limit(500);
    items = await describeItems((data ?? []) as { entity: string; entity_id: string | null; action: string; message: string; created_at: string }[]);
  }

  const driftRows = (drift ?? []) as { id: string; course_id: string; talentlms_user_id: string; name_ciphertext: string | null; first_seen_at: string; last_seen_at: string }[];
  const courseIds = [...new Set(driftRows.map((row) => row.course_id))];
  const { data: courseRows } = courseIds.length ? await admin().from("courses").select("id, title").in("id", courseIds) : { data: [] };
  const titles = new Map((courseRows ?? []).map((row) => [row.id as string, row.title as string]));
  const driftView: DriftView[] = driftRows.map((row) => ({
    id: row.id,
    courseTitle: titles.get(row.course_id) ?? "Unknown course",
    talentlmsUserId: row.talentlms_user_id,
    name: row.name_ciphertext ? safeDecrypt(row.name_ciphertext) : "",
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
  }));

  const running = (rows ?? []).some((row) => row.run_date === today && row.status === "running" && !isStale(row.status as string, row.started_at as string, now));
  return { runs, selected, items, drift: driftView, running };
}

/** Puts a learner's name next to enrolment failures, for the admin only (never stored in the log). */
async function describeItems(rows: { entity: string; entity_id: string | null; action: string; message: string; created_at: string }[]): Promise<CrudItemView[]> {
  const enrolmentIds = rows.filter((row) => row.entity === "enrolment" && row.entity_id).map((row) => row.entity_id as string);
  const { data: enrolments } = enrolmentIds.length ? await admin().from("enrolments").select("id, user_id").in("id", enrolmentIds) : { data: [] };
  const users = await loadUsers((enrolments ?? []).map((row) => row.user_id as string));
  const userByEnrolment = new Map((enrolments ?? []).map((row) => [row.id as string, users.find((user) => user.id === row.user_id)]));
  return rows.map((row) => {
    const user = row.entity === "enrolment" && row.entity_id ? userByEnrolment.get(row.entity_id) : undefined;
    const label =
      row.entity === "enrolment"
        ? user
          ? `${user.name} (${user.email})`
          : `Enrolment ${row.entity_id?.slice(0, 8) ?? ""}`
        : row.entity === "talentlms_user"
          ? `TalentLMS user ${row.entity_id ?? ""}`
          : row.entity === "course"
            ? "Course"
            : "Whole run";
    return { entity: row.entity, label, action: row.action, message: row.message, at: row.created_at };
  });
}

function safeDecrypt(value: string): string {
  try {
    return decryptString(value);
  } catch {
    return "";
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}
