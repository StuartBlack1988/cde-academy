// Background "CRUD" jobs that pull data in from other systems, and their run log.
// Every run writes its own crud_runs row, with the date (SAST) it belongs to and how
// each course went. Failures email every admin with a link to the admin portal's System tab.
//
// The rules (what to change, when a run counts as failed) are in lib/lms-sync.ts.

import { decideAccess } from "./access";
import { loadUsers } from "./accounts";
import { extensionOpen, revokeEnrolment, snapshot, withQueueLock, type Enrolment } from "./commerce";
import { decryptString, encryptString } from "./crypto";
import { admin, logIfFailed, must } from "./db";
import { forLog, internal } from "./errors";
import { systemNotificationRecipients } from "./profile";
import { crudFailureEmail, crudRecoveredEmail, type CrudCounts } from "./emails";
import {
  STALE_RUN_MS,
  addDays,
  courseStatus,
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
  type CourseResult,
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

/** Opens a new run row for the job. Throws if a run of that job is already going. */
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

type FailedItem = { entity: string; entityId: string | null; courseId?: string | null; action: string; message: string };

async function recordItem(run: RunHandle, item: FailedItem) {
  await logIfFailed(admin().from("crud_run_items").insert({
    run_id: run.id,
    attempt: run.attempt,
    entity: item.entity,
    entity_id: item.entityId,
    course_id: item.courseId ?? null,
    action: item.action,
    message: item.message.slice(0, 1000),
  }), "Recording a failed sync item");
}

async function finishRun(run: RunHandle, status: "success" | "partial" | "failed", counts: Counts, error: string | null, courseResults: CourseResult[]) {
  const { error: writeError } = await admin()
    .from("crud_runs")
    .update({ status, finished_at: new Date().toISOString(), error, course_results: courseResults, ...counts })
    .eq("id", run.id);
  if (writeError) console.error("Could not save the CRUD run result", { run: run.id, error: writeError.message });
}

// ---- TalentLMS sync ----

/**
 * Starts a TalentLMS sync run row and then runs the sync. Use `startRun` +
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
  const courseResults: CourseResult[] = [];
  try {
    if (!talentConfigured()) throw new Error("TalentLMS is not configured: TALENTLMS_DOMAIN and TALENTLMS_API_KEY must both be set.");
    const result = await withQueueLock((renew) => syncAllCourses(run, counts, renew, courseResults));
    status = runStatus({ fatal: false, failedItems: counts.failed_items, courses: result.courses, coursesFailed: result.coursesFailed });
    if (status === "failed") reason = `Every course failed. First error: ${result.firstError ?? "unknown"}`;
    else if (status === "partial") reason = `${counts.failed_items} of ${counts.checked + counts.failed_items} items failed. First error: ${result.firstError ?? "unknown"}`;
  } catch (error) {
    status = "failed";
    reason = messageOf(error);
    await recordItem(run, { entity: "job", entityId: null, action: "run", message: reason }).catch(() => undefined);
  }
  await finishRun(run, status, counts, reason, courseResults);
  await notifyAdmins(run.id, origin, run.previousStatus).catch((error) => console.error("CRUD alert failed", forLog(error)));
  return { runId: run.id, status };
}

async function syncAllCourses(run: RunHandle, counts: Counts, renew: () => Promise<void>, results: CourseResult[]) {
  const [{ data: courseRows }, { data: openRows }] = await Promise.all([
    admin().from("courses").select("id, title, talentlms_course_id"),
    admin().from("enrolments").select("course_id").eq("lms_access", "open"),
  ]);
  const withOpen = new Set((openRows ?? []).map((row) => row.course_id as string));
  const courses = ((courseRows ?? []) as CourseRow[]).filter((course) => course.talentlms_course_id || withOpen.has(course.id));
  let coursesFailed = 0;
  let firstError: string | null = null;
  const fail = async (item: FailedItem) => {
    counts.failed_items++;
    firstError ??= item.message;
    await recordItem(run, item);
  };
  const courseFailed = async (course: CourseRow, why: string) => {
    coursesFailed++;
    results.push({ courseId: course.id, title: course.title, status: "failed", checked: 0, failed: 1, error: why });
    await fail({ entity: "course", entityId: course.id, courseId: course.id, action: "fetch", message: `${course.title}: ${why}` });
  };

  for (const course of courses) {
    await renew();
    if (!course.talentlms_course_id) {
      await courseFailed(course, "has open enrolments but no TalentLMS course id. Add it on the Products tab.");
      continue;
    }
    let roster;
    try {
      roster = parseRoster(await talentCourseUsers(course.talentlms_course_id));
    } catch (error) {
      await courseFailed(course, `could not read the course from TalentLMS (${messageOf(error)})`);
      continue;
    }
    const { data } = await admin().from("enrolments").select("*").eq("course_id", course.id).not("talentlms_user_id", "is", null);
    const enrolments = (data ?? []) as Enrolment[];
    const byId = new Map(enrolments.map((row) => [row.id, row]));
    const plan = planSync(enrolments.map(toLocal), roster, new Date());
    counts.checked += enrolments.length;

    const flagged: string[] = [];
    let failedHere = 0;
    let firstHere: string | null = null;
    for (const action of plan.actions) {
      try {
        await applyAction(action, course, byId, counts, flagged);
      } catch (error) {
        const why = `${actionLabel(action)} failed (${messageOf(error)})`;
        failedHere++;
        firstHere ??= why;
        await fail({
          entity: action.kind === "flag" ? "talentlms_user" : "enrolment",
          entityId: action.kind === "flag" ? action.talentlmsUserId : action.enrolmentId,
          courseId: course.id,
          action: action.kind,
          message: `${course.title}: ${why}`,
        });
      }
    }
    results.push({
      courseId: course.id,
      title: course.title,
      status: courseStatus({ fetchFailed: false, failedItems: failedHere }),
      checked: enrolments.length,
      failed: failedHere,
      error: firstHere,
    });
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
      if (error) throw internal(error);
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
        await logIfFailed(admin().from("enrolments").update({ lms_status: "missing" }).eq("id", action.enrolmentId), "Recording TalentLMS state");
        throw error;
      }
      await must(admin().from("enrolments").update({ lms_status: "enrolled" }).eq("id", action.enrolmentId));
      counts.created++;
      return;
    }
    case "remove": {
      await removeFromTalentCourse(action.talentlmsUserId, course.talentlms_course_id);
      await must(admin().from("enrolments").update({ lms_status: "removed" }).eq("id", action.enrolmentId));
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
      if (error) throw internal(error);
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
    await logIfFailed(admin().from("enrolments").update({ progress_synced_at: at }).in("id", ids.slice(index, index + 200)), "Stamping progress sync");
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
  const { data: rows } = await admin().from("crud_runs").select("*").eq("job", job).order("started_at", { ascending: false }).limit(20);
  const runs = (rows ?? []) as RunRow[];

  for (const run of runs) {
    if (isStale(run.status, run.started_at, now)) {
      await must(
        admin()
          .from("crud_runs")
          .update({ status: "failed", finished_at: now.toISOString(), error: "Timed out: the run stopped before it finished (most likely the hosting time limit)." })
          .eq("id", run.id)
          .eq("status", "running"),
      );
    }
  }

  const hasEarlier = runs.some((run) => run.run_date < today);
  if (!runs.some((run) => run.run_date === today) && hasEarlier) {
    await logIfFailed(admin().from("crud_runs").insert({
      job,
      run_date: today,
      status: "missed",
      trigger: "monitor",
      started_at: now.toISOString(),
      finished_at: now.toISOString(),
      error: "No run was recorded for last night. The scheduled job did not start (check Vercel → Cron Jobs).",
    }), "Recording a missed sync");
  }

  // Today's and yesterday's runs that still need an alert, e.g. one marked timed out above.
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
  course_results: CourseResult[] | null;
};

function crudUrl(runId: string, origin?: string): string | null {
  const base = (process.env.APP_URL || origin || "").replace(/\/$/, "");
  return base ? `${base}/admin?tab=system&run=${runId}#run-details` : null;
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

  const recipients = await systemNotificationRecipients();
  const { sendMail } = await import("./mailer");
  const errors: string[] = [];
  let sent = 0;
  for (const to of recipients) {
    try {
      await sendMail({ to, ...email });
      sent++;
    } catch (error) {
      errors.push(messageOf(error));
    }
  }
  if (recipients.length === 0) errors.push("There are no admins to email.");
  await logIfFailed(admin()
    .from("crud_runs")
    .update({
      alerted_at: sent > 0 ? new Date().toISOString() : null,
      alert_error: errors.length ? `${errors.length} of ${Math.max(recipients.length, 1)} alert emails failed: ${errors[0]}` : null,
    })
    .eq("id", run.id), "Recording sync alerts");
}

// ---- Admin portal, System tab ----

export type CrudItemView = { entity: string; label: string; action: string; message: string; at: string };

/** One course in a run's details, with why it failed (if it did). */
export type RunCourseView = {
  courseId: string | null;
  title: string;
  status: string;
  checked: number | null;
  failed: number;
  error: string | null;
  items: CrudItemView[];
};

export type CrudRunView = {
  id: string | null;
  job: string;
  jobLabel: string;
  runDate: string;
  status: string;
  trigger: string | null;
  /** Which run of its day this was: 1 for the first. */
  attempts: number;
  startedAt: string | null;
  durationMs: number | null;
  counts: CrudCounts | null;
  error: string | null;
  alertError: string | null;
  alertedAt: string | null;
  courses: RunCourseView[];
  /** Failures that belong to no course, e.g. the whole run could not start. */
  otherFailures: CrudItemView[];
};

export type DriftView = { id: string; courseTitle: string; talentlmsUserId: string; name: string; firstSeenAt: string; lastSeenAt: string };

const TAB_DAYS = 30;
const TAB_RUNS = 200;

type ItemRow = { run_id: string; entity: string; entity_id: string | null; course_id: string | null; action: string; message: string; created_at: string };

export async function crudOverview() {
  const now = new Date();
  const today = sastDate(now);
  const job = TALENT_SYNC_JOB;
  const [{ data: rows }, { data: first }, { data: courseRows }] = await Promise.all([
    admin()
      .from("crud_runs")
      .select("*")
      .eq("job", job)
      .gte("run_date", addDays(today, -(TAB_DAYS - 1)))
      .order("started_at", { ascending: false })
      .limit(TAB_RUNS),
    admin().from("crud_runs").select("run_date").eq("job", job).order("run_date").limit(1),
    admin().from("courses").select("id, title"),
  ]);
  const titles = new Map((courseRows ?? []).map((row) => [row.id as string, row.title as string]));
  const runRows = (rows ?? []) as RunRow[];

  const runIds = runRows.map((row) => row.id);
  const { data: itemRows } = runIds.length
    ? await admin().from("crud_run_items").select("*").in("run_id", runIds).order("created_at").limit(5000)
    : { data: [] };
  const items = (itemRows ?? []) as ItemRow[];
  const described = await describeItems(items);
  const itemsByRun = new Map<string, { row: ItemRow; view: CrudItemView; courseId: string | null }[]>();
  items.forEach((row, index) => {
    const list = itemsByRun.get(row.run_id) ?? [];
    list.push({ row, view: described.views[index], courseId: row.course_id ?? described.courseOf[index] });
    itemsByRun.set(row.run_id, list);
  });

  const runs = fillMissedDays(runRows, {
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
        courses: [],
        otherFailures: [],
      };
    }
    const stale = isStale(row.status, row.started_at, now);
    const runItems = itemsByRun.get(row.id) ?? [];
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
      ...groupByCourse(row.course_results ?? [], runItems, titles),
    };
  });

  const running = runRows.some((row) => row.status === "running" && !isStale(row.status, row.started_at, now));
  return { runs, running };
}

/**
 * Learners on a TalentLMS course with no enrolment here (found by the nightly sync), for the admin
 * portal's Seats tab.
 */
export async function lmsDrift(): Promise<DriftView[]> {
  const [{ data: drift }, { data: courseRows }] = await Promise.all([
    admin().from("lms_drift").select("*").is("resolved_at", null).order("last_seen_at", { ascending: false }).limit(200),
    admin().from("courses").select("id, title"),
  ]);
  const titles = new Map((courseRows ?? []).map((row) => [row.id as string, row.title as string]));
  const driftRows = (drift ?? []) as { id: string; course_id: string; talentlms_user_id: string; name_ciphertext: string | null; first_seen_at: string; last_seen_at: string }[];
  return driftRows.map((row) => ({
    id: row.id,
    courseTitle: titles.get(row.course_id) ?? "Unknown course",
    talentlmsUserId: row.talentlms_user_id,
    name: row.name_ciphertext ? safeDecrypt(row.name_ciphertext) : "",
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
  }));
}

/**
 * Every course the run looked at (from course_results) with its failures. Runs from
 * before course_results was kept list only the courses that had failures.
 */
function groupByCourse(
  results: CourseResult[],
  items: { row: ItemRow; view: CrudItemView; courseId: string | null }[],
  titles: Map<string, string>,
): { courses: RunCourseView[]; otherFailures: CrudItemView[] } {
  const courses: RunCourseView[] = results.map((result) => ({
    courseId: result.courseId,
    title: result.title,
    status: result.status,
    checked: result.checked,
    failed: result.failed,
    error: result.error,
    items: [],
  }));
  const byId = new Map(courses.map((course) => [course.courseId, course]));
  const otherFailures: CrudItemView[] = [];
  for (const { row, view, courseId } of items) {
    if (!courseId) {
      otherFailures.push(view);
      continue;
    }
    let course = byId.get(courseId);
    if (!course) {
      course = { courseId, title: titles.get(courseId) ?? "Unknown course", status: "failed", checked: null, failed: 0, error: null, items: [] };
      byId.set(courseId, course);
      courses.push(course);
    }
    if (!results.length) {
      course.failed++;
      course.error ??= stripCoursePrefix(row.message, course.title);
      if (row.entity !== "course") course.status = "partial";
    }
    // A course that could not be read has one failure, already shown as the course's reason.
    if (row.entity !== "course") course.items.push({ ...view, message: stripCoursePrefix(view.message, course.title) });
  }
  // Failed courses first, then partial, then the rest, each by title.
  const rank: Record<string, number> = { failed: 0, partial: 1 };
  courses.sort((a, b) => (rank[a.status] ?? 2) - (rank[b.status] ?? 2) || a.title.localeCompare(b.title));
  return { courses, otherFailures };
}

function stripCoursePrefix(message: string, title: string): string {
  return message.startsWith(`${title}: `) ? message.slice(title.length + 2) : message;
}

/**
 * Puts a learner's name next to enrolment failures, for the admin only (never stored in
 * the log), and works out the course of older failures that were saved without one.
 */
async function describeItems(rows: ItemRow[]): Promise<{ views: CrudItemView[]; courseOf: (string | null)[] }> {
  const enrolmentIds = [...new Set(rows.filter((row) => row.entity === "enrolment" && row.entity_id).map((row) => row.entity_id as string))];
  const { data: enrolments } = enrolmentIds.length ? await admin().from("enrolments").select("id, user_id, course_id").in("id", enrolmentIds) : { data: [] };
  const users = await loadUsers((enrolments ?? []).map((row) => row.user_id as string));
  const enrolmentById = new Map((enrolments ?? []).map((row) => [row.id as string, row]));
  const views = rows.map((row) => {
    const enrolment = row.entity === "enrolment" && row.entity_id ? enrolmentById.get(row.entity_id) : undefined;
    const user = enrolment ? users.find((person) => person.id === enrolment.user_id) : undefined;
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
  const courseOf = rows.map((row) => {
    if (row.course_id) return row.course_id;
    if (row.entity === "course") return row.entity_id;
    if (row.entity === "enrolment" && row.entity_id) return (enrolmentById.get(row.entity_id)?.course_id as string | undefined) ?? null;
    return null;
  });
  return { views, courseOf };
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
