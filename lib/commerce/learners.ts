/** A student's courses: the portal, opening a course in TalentLMS, progress, and ending access. */
import { canExtend, decideAccess } from "../access";
import { type AppUser, loadUsers } from "../accounts";
import { emailHash, normaliseEmail } from "../crypto";
import { admin, logIfFailed, must } from "../db";
import { seatExtensionRequestEmail } from "../emails";
import { sendMail } from "../mailer";
import { removeFromTalentCourse, setTalentUserActive, talentLoginUrl, talentProgress } from "../talent";
import { after } from "next/server";
import { liveLmsStatus, type LmsStatus } from "./admin";
import { refundOffer } from "./refunds";
import { type Course, courseById, coursesById, type Enrolment, extensionOpen, organisationName, publicCourse, settings, snapshot } from "./shared";
import { forLog } from "../errors";

export async function openCourse(user: AppUser, enrolmentId: string, origin: string): Promise<string> {
  const enrolment = await enrolmentVisibleToStudent(user.id, enrolmentId);
  const decision = decideAccess(snapshot(enrolment, await extensionOpen(enrolment)), new Date());
  if (decision === "revoke_time" || decision === "revoke_completed") {
    await revokeEnrolment(enrolment, decision === "revoke_time" ? "time_ended" : "completed");
    throw new Error(decision === "revoke_time" ? "Access has ended." : "The course is complete and LMS access has ended.");
  }
  if (decision === "refuse") {
    throw new Error(enrolment.revoke_reason === "refunded" ? "This enrolment was refunded." : "LMS access has ended.");
  }
  if (!enrolment.talentlms_user_id) throw new Error("Payment was received and access is being prepared.");
  const url = await talentLoginUrl(enrolment.talentlms_user_id, `${origin}/student`);
  // Use starts counting, for refunds, the first time the course is opened.
  if (!enrolment.first_opened_at) {
    // Not worth refusing the course over, but it decides refunds, so a failure is logged.
    await logIfFailed(
      admin().from("enrolments").update({ first_opened_at: new Date().toISOString() }).eq("id", enrolment.id).is("first_opened_at", null),
      `Recording first open of enrolment ${enrolment.id}`,
    );
  }
  return url;
}

export async function revokeEnrolment(enrolment: Enrolment, reason: "time_ended" | "completed" | "refunded" | "account_deleted"): Promise<void> {
  await must(
    admin()
      .from("enrolments")
      .update({
        lms_access: "revoked",
        revoke_reason: reason,
        completed_at: reason === "completed" ? enrolment.completed_at ?? new Date().toISOString() : enrolment.completed_at,
      })
      .eq("id", enrolment.id),
  );
  const course = await courseById(enrolment.course_id);
  if (!enrolment.talentlms_user_id || !course.talentlms_course_id) return;
  try {
    await removeFromTalentCourse(enrolment.talentlms_user_id, course.talentlms_course_id);
    await logIfFailed(admin().from("enrolments").update({ lms_status: "removed" }).eq("id", enrolment.id), "Recording TalentLMS removal");
    const { data: others } = await admin()
      .from("enrolments")
      .select("id")
      .eq("talentlms_user_id", enrolment.talentlms_user_id)
      .eq("lms_access", "open")
      .neq("id", enrolment.id);
    if (!others || others.length === 0) await setTalentUserActive(enrolment.talentlms_user_id, false);
  } catch {
    // The portal already refuses access. The next open-course click or cron tries TalentLMS again.
  }
}

async function enrolmentVisibleToStudent(userId: string, enrolmentId: string): Promise<Enrolment> {
  const { data } = await admin().from("enrolments").select("*").eq("id", enrolmentId).eq("user_id", userId).maybeSingle();
  if (!data) throw new Error("Course not found");
  return data as Enrolment;
}

export async function ownIndividualEnrolment(userId: string, enrolmentId?: string): Promise<Enrolment> {
  if (!enrolmentId) throw new Error("Choose a course to extend");
  const enrolment = await enrolmentVisibleToStudent(userId, enrolmentId);
  if (enrolment.source !== "individual") throw new Error("Ask your organisation to extend this course");
  return enrolment;
}

export async function studentPortal(user: AppUser) {
  // TalentLMS is slow. Give the progress refresh a moment so fresh numbers usually show,
  // but never hold the page for it: whatever is left finishes after the response.
  const sync = syncLearner(user.id).catch((error) => console.error("Learner progress sync failed", forLog(error)));
  const settled = await Promise.race([sync.then(() => true), new Promise<false>((resolve) => setTimeout(() => resolve(false), SYNC_WAIT_MS))]);
  if (!settled) after(() => sync);
  const { data } = await admin().from("enrolments").select("*").eq("user_id", user.id);
  const all = (data ?? []) as Enrolment[];
  const refunded = (row: Enrolment) => row.revoke_reason === "refunded";
  // A refunded course stays on My courses as history until it's bought again; then only the new enrolment shows.
  const liveCourses = new Set(all.filter((row) => !refunded(row)).map((row) => row.course_id));
  const rows = all.filter((row) => !refunded(row) || !liveCourses.has(row.course_id));
  const orgIds = [...new Set(rows.map((row) => row.organisation_id).filter((id): id is string => Boolean(id)))];
  const [{ data: published }, { data: openInvites }, { data: orgs }] = await Promise.all([
    admin().from("courses").select("*").eq("published", true).order("title"),
    admin().from("seat_assignments").select("course_id").eq("email_hash", emailHash(normaliseEmail(user.email))).eq("status", "invited"),
    orgIds.length ? admin().from("organisations").select("id, name").in("id", orgIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  const courses = await coursesById(rows.map((row) => row.course_id), (published ?? []) as Course[]);
  // Courses to offer: published, and no seat for this person (no enrolment unless refunded, no open invite).
  const taken = new Set([...liveCourses, ...(openInvites ?? []).map((invite) => invite.course_id as string)]);
  const available = ((published ?? []) as Course[])
    .filter((course) => !taken.has(course.id))
    .map((course) => publicCourse(course));
  const orgName = new Map((orgs ?? []).map((org) => [org.id as string, org.name as string]));
  const [live, config] = await Promise.all([liveLmsStatus(rows, courses, PORTAL_TALENT_WAIT_MS), settings()]);
  const enrolments = await Promise.all(
    rows.map(async (row) => {
      const course = courses.get(row.course_id) as Course;
      const refund = await refundOffer(user, row);
      return {
        id: row.id,
        courseTitle: course.title,
        courseSlug: course.slug,
        progress: row.progress_percent,
        accessEndsAt: row.access_ends_at,
        accessStartsAt: row.access_starts_at,
        lmsAccess: row.lms_access,
        revokeReason: row.revoke_reason,
        source: row.source,
        preparing: row.lms_access === "open" && !row.talentlms_user_id,
        canExtend: row.source === "individual" && canExtend(snapshot(row, false)),
        canRequestExtension: row.source === "org_seat" && Boolean(row.organisation_id) && canExtend(snapshot(row, false)),
        organisationName: row.organisation_id ? (orgName.get(row.organisation_id) ?? "") : "",
        lms: live.get(row.id)?.lms ?? ("unknown" as LmsStatus),
        liveProgress: live.get(row.id)?.progress ?? row.progress_percent,
        extensionPriceCents: course.extension_price_cents,
        lapsedExtensionFeeCents: config.lapsed_extension_fee_cents,
        additionalMonths: course.additional_months,
        ...refund,
      };
    }),
  );
  return { name: user.name, roles: user.roles, emailConfirmed: user.emailConfirmed, enrolments, available };
}

const SYNC_WAIT_MS = 1500;
export const PORTAL_TALENT_WAIT_MS = 4000;

/**
 * A learner on an organisation seat asks for more time: emails the organisation's
 * admins, who can then pay for the extension in the organisation portal.
 */
export async function requestSeatExtension(user: AppUser, enrolmentId: string, origin: string): Promise<void> {
  const enrolment = await enrolmentVisibleToStudent(user.id, enrolmentId);
  if (enrolment.source !== "org_seat" || !enrolment.organisation_id) throw new Error("This course is yours to extend. Use Pay for an extension instead.");
  if (!canExtend(snapshot(enrolment, false))) throw new Error("This course cannot be extended");
  const [course, { data: members }, organisation] = await Promise.all([
    courseById(enrolment.course_id),
    admin().from("organisation_members").select("user_id").eq("organisation_id", enrolment.organisation_id),
    organisationName(enrolment.organisation_id),
  ]);
  const clientAdmins = (await loadUsers((members ?? []).map((row) => row.user_id as string))).filter(
    (person) => person.roles.includes("client") && person.id !== user.id,
  );
  if (clientAdmins.length === 0) throw new Error("Your organisation has no admin to ask. Please contact CDE Academy.");
  const email = seatExtensionRequestEmail({
    learnerName: user.name,
    learnerEmail: user.email,
    courseTitle: course.title,
    organisation: organisation ?? "your organisation",
    accessEndsAt: enrolment.access_ends_at,
    progress: enrolment.progress_percent,
    monthPriceCents: course.extension_price_cents,
    origin,
  });
  await Promise.all(clientAdmins.map((person) => sendMail({ to: person.email, ...email })));
  await logIfFailed(
    admin().from("audit_log").insert({
      actor_id: user.id,
      action: "seat_extension_requested",
      detail: { enrolmentId, organisationId: enrolment.organisation_id, notified: clientAdmins.length },
    }),
    "Audit log",
  );
}

async function syncLearner(userId: string): Promise<void> {
  const { data } = await admin().from("enrolments").select("*").eq("user_id", userId).eq("lms_access", "open");
  const rows = ((data ?? []) as Enrolment[]).filter((row) => row.talentlms_user_id);
  if (rows.length === 0) return;
  const courses = await coursesById(rows.map((row) => row.course_id));
  await Promise.all(
    rows.map(async (row) => {
      const course = courses.get(row.course_id) as Course;
      if (!course.talentlms_course_id) return;
      try {
        const progress = await talentProgress(row.talentlms_user_id as string, course.talentlms_course_id);
        const completedAt = progress.completed && !row.completed_at ? new Date().toISOString() : row.completed_at;
        await must(
          admin()
            .from("enrolments")
            .update({ progress_percent: progress.percent, completed_at: completedAt, progress_synced_at: new Date().toISOString() })
            .eq("id", row.id),
        );
        const updated = { ...row, completed_at: completedAt, progress_percent: progress.percent };
        const decision = decideAccess(snapshot(updated, await extensionOpen(updated)), new Date());
        if (decision === "revoke_completed" || decision === "revoke_time") {
          await revokeEnrolment(updated, decision === "revoke_time" ? "time_ended" : "completed");
        }
      } catch {
        // Progress refresh is best-effort. The open-course route still enforces access.
      }
    }),
  );
}

/** A course someone is or was enrolled on, for the admin user view and the profile page. */
export type UserCourse = {
  enrolmentId: string;
  courseTitle: string;
  source: string;
  organisationName: string;
  accessStartsAt: string;
  accessEndsAt: string;
  lmsAccess: "open" | "revoked";
  revokeReason: string | null;
  /** Last synced from TalentLMS. */
  progress: number;
  completedAt: string | null;
  canExtend: boolean;
  additionalMonths: number;
};

export async function userCourses(userId: string): Promise<UserCourse[]> {
  const { data } = await admin().from("enrolments").select("*").eq("user_id", userId).order("access_starts_at", { ascending: false });
  const rows = (data ?? []) as Enrolment[];
  if (rows.length === 0) return [];
  const orgIds = [...new Set(rows.map((row) => row.organisation_id).filter((id): id is string => Boolean(id)))];
  const [courses, { data: orgs }] = await Promise.all([
    coursesById(rows.map((row) => row.course_id)),
    orgIds.length ? admin().from("organisations").select("id, name").in("id", orgIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  const orgName = new Map((orgs ?? []).map((org) => [org.id as string, org.name as string]));
  return rows.map((row) => ({
    enrolmentId: row.id,
    courseTitle: courses.get(row.course_id)?.title ?? "Unknown course",
    source: row.source,
    organisationName: row.organisation_id ? (orgName.get(row.organisation_id) ?? "") : "",
    accessStartsAt: row.access_starts_at,
    accessEndsAt: row.access_ends_at,
    lmsAccess: row.lms_access,
    revokeReason: row.revoke_reason,
    progress: row.progress_percent,
    completedAt: row.completed_at,
    canExtend: canExtend(snapshot(row, false)),
    additionalMonths: courses.get(row.course_id)?.additional_months ?? 1,
  }));
}
