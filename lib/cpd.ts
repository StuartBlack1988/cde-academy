// CPD credits: why the profile asks for HPCSA and Nursing Council numbers (POPIA s 13). CDE Academy
// applies to the HPCSA each week for learners who completed a course, using the admin CPD report;
// every learner also gets a completion email with what they need to apply themselves.

import { loadUser } from "./accounts";
import { decryptString } from "./crypto";
import { admin, logIfFailed } from "./db";
import { courseCompletedEmail } from "./emails";
import { forLog } from "./errors";
import { sendMail } from "./mailer";

const decryptOrEmpty = (value: unknown) => {
  if (typeof value !== "string" || !value) return "";
  try {
    return decryptString(value);
  } catch {
    return "";
  }
};

export type CpdRow = {
  enrolmentId: string;
  completedAt: string;
  name: string;
  email: string;
  hpcsaNumber: string;
  nursingNumber: string;
  courseTitle: string;
  cpdPoints: number;
};

/** Everyone who completed a course between `from` and `to` (dates, inclusive, SAST), oldest first. */
export async function cpdCompletions(from: string, to: string): Promise<CpdRow[]> {
  const start = new Date(`${from}T00:00:00+02:00`).toISOString();
  const end = new Date(new Date(`${to}T00:00:00+02:00`).getTime() + 24 * 3600 * 1000).toISOString();
  const { data: enrolments, error } = await admin()
    .from("enrolments")
    .select("id, user_id, course_id, completed_at")
    .gte("completed_at", start)
    .lt("completed_at", end)
    .order("completed_at", { ascending: true })
    .limit(5000);
  if (error) throw new Error("Could not load the completions.");
  const rows = enrolments ?? [];
  if (rows.length === 0) return [];
  const userIds = [...new Set(rows.map((row) => row.user_id))];
  const courseIds = [...new Set(rows.map((row) => row.course_id))];
  const [{ data: profiles }, { data: courses }] = await Promise.all([
    admin().from("profiles").select("id, name_ciphertext, email_ciphertext, hpcsa_number_ciphertext, nursing_number_ciphertext, deleted_at").in("id", userIds),
    admin().from("courses").select("id, title, cpd_points").in("id", courseIds),
  ]);
  const result: CpdRow[] = [];
  for (const row of rows) {
    const profile = (profiles ?? []).find((item) => item.id === row.user_id);
    const course = (courses ?? []).find((item) => item.id === row.course_id);
    // A deleted account's details are gone; there is nobody to claim for.
    if (!profile || profile.deleted_at || !course) continue;
    result.push({
      enrolmentId: row.id,
      completedAt: row.completed_at as string,
      name: decryptOrEmpty(profile.name_ciphertext),
      email: decryptOrEmpty(profile.email_ciphertext),
      hpcsaNumber: decryptOrEmpty(profile.hpcsa_number_ciphertext),
      nursingNumber: decryptOrEmpty(profile.nursing_number_ciphertext),
      courseTitle: course.title,
      cpdPoints: course.cpd_points,
    });
  }
  return result;
}

const csvCell = (value: string | number) => {
  const text = String(value);
  // Quote everything, and stop a spreadsheet from treating a value as a formula.
  return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
};

export function cpdCsv(rows: CpdRow[]): string {
  const header = ["Completed (SAST)", "Name", "Email", "HPCSA number", "Nursing Council number", "Course", "CEUs"];
  const lines = rows.map((row) =>
    [
      new Date(row.completedAt).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "short", timeStyle: "short" }),
      row.name,
      row.email,
      row.hpcsaNumber,
      row.nursingNumber,
      row.courseTitle,
      row.cpdPoints,
    ]
      .map(csvCell)
      .join(","),
  );
  return [header.map(csvCell).join(","), ...lines].join("\r\n") + "\r\n";
}

/**
 * Emails the learner their completion details for CPD credits, once per enrolment. Never throws:
 * course completion must not fail because an email did.
 */
export async function sendCompletionEmail(enrolmentId: string, origin?: string): Promise<void> {
  try {
    // Claim the notice first, so two workers can't both send it.
    const { data: claimed } = await admin()
      .from("enrolments")
      .update({ completion_notified_at: new Date().toISOString() })
      .eq("id", enrolmentId)
      .is("completion_notified_at", null)
      .select("user_id, course_id, completed_at")
      .maybeSingle();
    if (!claimed?.completed_at) return;
    const [user, { data: profile }, { data: course }] = await Promise.all([
      loadUser(claimed.user_id),
      admin().from("profiles").select("hpcsa_number_ciphertext, nursing_number_ciphertext").eq("id", claimed.user_id).maybeSingle(),
      admin().from("courses").select("title, cpd_points, landing").eq("id", claimed.course_id).maybeSingle(),
    ]);
    if (!user || user.deleted || !course) return;
    const landing = (course.landing ?? {}) as { accreditation?: string };
    try {
      await sendMail({
        to: user.email,
        ...courseCompletedEmail({
          name: user.name,
          courseTitle: course.title,
          completedAt: claimed.completed_at,
          cpdPoints: course.cpd_points,
          accreditation: landing.accreditation ?? "",
          hpcsaNumber: decryptOrEmpty(profile?.hpcsa_number_ciphertext),
          nursingNumber: decryptOrEmpty(profile?.nursing_number_ciphertext),
          origin,
        }),
      });
    } catch (error) {
      // Let a later completion check try again.
      await logIfFailed(admin().from("enrolments").update({ completion_notified_at: null }).eq("id", enrolmentId), "Releasing the completion notice");
      throw error;
    }
  } catch (error) {
    console.error(`Completion email for enrolment ${enrolmentId} failed`, forLog(error));
  }
}

/** Completions in the last this-many days that still need their email; older ones are left alone. */
const NOTICE_WINDOW_DAYS = 30;

/** Sends the completion email for recent completions that haven't had it. Run on every worker pass. */
export async function sendPendingCompletionEmails(): Promise<void> {
  const since = new Date(Date.now() - NOTICE_WINDOW_DAYS * 24 * 3600 * 1000).toISOString();
  const { data } = await admin()
    .from("enrolments")
    .select("id")
    .is("completion_notified_at", null)
    .gte("completed_at", since)
    .limit(100);
  for (const { id } of data ?? []) await sendCompletionEmail(id);
}
