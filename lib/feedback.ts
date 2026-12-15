// Course feedback: the one-time prompt after a learner completes a course, and the admin dashboard.

import { type AppUser, loadUsers } from "./accounts";
import { decryptString, encryptString } from "./crypto";
import { admin, logIfFailed } from "./db";
import { internal } from "./errors";
import { cleanFeedback, type FeedbackInput, type RatingSummary, summariseRatings } from "./feedback-math";

/** Decrypts a feedback text column; one unreadable value becomes "" rather than failing the whole page or export. */
export const openFeedbackText = (value: string | null) => {
  if (!value) return "";
  try {
    return decryptString(value);
  } catch {
    return "";
  }
};

export type PendingFeedback = { enrolmentId: string; courseTitle: string };

/** The learner's latest completed course that they haven't given (or skipped) feedback for. */
export async function pendingFeedback(userId: string): Promise<PendingFeedback | null> {
  const { data: completed } = await admin()
    .from("enrolments")
    .select("id, course_id, completed_at")
    .eq("user_id", userId)
    .not("completed_at", "is", null)
    .order("completed_at", { ascending: false })
    .limit(20);
  if (!completed?.length) return null;
  const { data: answered } = await admin()
    .from("course_feedback")
    .select("enrolment_id")
    .in("enrolment_id", completed.map((row) => row.id));
  const done = new Set((answered ?? []).map((row) => row.enrolment_id));
  const next = completed.find((row) => !done.has(row.id));
  if (!next) return null;
  const { data: course } = await admin().from("courses").select("title").eq("id", next.course_id).maybeSingle();
  return { enrolmentId: next.id, courseTitle: course?.title ?? "your course" };
}

/** Saves what the learner filled in, or that they skipped. Only their own completed course, and only once. */
export async function saveFeedback(user: AppUser, enrolmentId: string, input: FeedbackInput & { skip?: boolean }): Promise<void> {
  const { data: enrolment } = await admin().from("enrolments").select("id, user_id, course_id, completed_at").eq("id", enrolmentId).maybeSingle();
  if (!enrolment || enrolment.user_id !== user.id || !enrolment.completed_at) throw new Error("That course was not found.");
  const clean = cleanFeedback(input.skip ? {} : input);
  const { error } = await admin()
    .from("course_feedback")
    .upsert(
      {
        enrolment_id: enrolment.id,
        user_id: user.id,
        course_id: enrolment.course_id,
        skipped: clean.skipped,
        course_rating: clean.courseRating,
        academy_rating: clean.academyRating,
        course_comment_ciphertext: clean.courseComment ? encryptString(clean.courseComment) : null,
        academy_comment_ciphertext: clean.academyComment ? encryptString(clean.academyComment) : null,
        testimonial_ciphertext: clean.testimonial ? encryptString(clean.testimonial) : null,
        testimonial_consent: clean.testimonialConsent,
      },
      // A second submit (another tab, a double click) keeps the first answer.
      { onConflict: "enrolment_id", ignoreDuplicates: true },
    );
  if (error) throw internal(error, "Could not save your feedback. Please try again.");
}

// ---- The admin dashboard ----

export type FeedbackComment = { id: string; rating: number | null; text: string; at: string; course: string };
export type FeedbackTestimonial = { id: string; name: string; text: string; consent: boolean; at: string; course: string };

export type FeedbackReport = {
  from: string;
  to: string;
  courseId: string;
  courses: { id: string; title: string }[];
  responses: number;
  skipped: number;
  /** Completed courses in the dates whose learner hasn't been asked yet (not back in a portal since). */
  awaiting: number;
  course: RatingSummary;
  academy: RatingSummary;
  courseComments: FeedbackComment[];
  academyComments: FeedbackComment[];
  testimonials: FeedbackTestimonial[];
};

/** Feedback given between `from` and `to` (YYYY-MM-DD, inclusive, SAST), for one course or all (`courseId` ""). */
export async function feedbackReport(from: string, to: string, courseId = ""): Promise<FeedbackReport> {
  const start = new Date(`${from}T00:00:00+02:00`).toISOString();
  const end = new Date(new Date(`${to}T00:00:00+02:00`).getTime() + 24 * 3600 * 1000).toISOString();
  const { data: courses } = await admin().from("courses").select("id, title").order("title");
  const courseList = courses ?? [];
  const course = courseList.some((item) => item.id === courseId) ? courseId : "";

  let feedbackQuery = admin().from("course_feedback").select("*").gte("created_at", start).lt("created_at", end).order("created_at", { ascending: false }).limit(2000);
  let completionsQuery = admin().from("enrolments").select("id").gte("completed_at", start).lt("completed_at", end).limit(5000);
  if (course) {
    feedbackQuery = feedbackQuery.eq("course_id", course);
    completionsQuery = completionsQuery.eq("course_id", course);
  }
  const [{ data: rows, error }, { data: completions }] = await Promise.all([feedbackQuery, completionsQuery]);
  if (error) throw internal(error, "Could not load the feedback.");
  const feedback = rows ?? [];

  const asked = new Set(feedback.map((row) => row.enrolment_id));
  let awaiting = 0;
  const completedIds = (completions ?? []).map((row) => row.id).filter((id) => !asked.has(id));
  if (completedIds.length) {
    // Feedback for these may have been given outside the dates; only count those never asked.
    const { data: elsewhere } = await admin().from("course_feedback").select("enrolment_id").in("enrolment_id", completedIds.slice(0, 1000));
    const seen = new Set((elsewhere ?? []).map((row) => row.enrolment_id));
    awaiting = completedIds.filter((id) => !seen.has(id)).length;
  }

  const answered = feedback.filter((row) => !row.skipped);
  const titles = new Map(courseList.map((item) => [item.id, item.title]));
  const comment = (row: (typeof answered)[number], ciphertext: string | null, rating: number | null): FeedbackComment[] => {
    const text = openFeedbackText(ciphertext);
    return text ? [{ id: row.id, rating, text, at: row.created_at, course: titles.get(row.course_id) ?? "" }] : [];
  };
  const withTestimonial = answered.filter((row) => row.testimonial_ciphertext);
  const people = new Map((await loadUsers(withTestimonial.flatMap((row) => (row.user_id ? [row.user_id] : [])))).map((person) => [person.id, person]));

  return {
    from,
    to,
    courseId: course,
    courses: courseList,
    responses: answered.length,
    skipped: feedback.length - answered.length,
    awaiting,
    course: summariseRatings(answered.map((row) => row.course_rating)),
    academy: summariseRatings(answered.map((row) => row.academy_rating)),
    courseComments: answered.flatMap((row) => comment(row, row.course_comment_ciphertext, row.course_rating)),
    academyComments: answered.flatMap((row) => comment(row, row.academy_comment_ciphertext, row.academy_rating)),
    testimonials: withTestimonial.flatMap((row) => {
      const text = openFeedbackText(row.testimonial_ciphertext);
      const person = row.user_id ? people.get(row.user_id) : undefined;
      if (!text || !person || person.deleted) return [];
      return [{ id: row.id, name: person.name, text, consent: row.testimonial_consent, at: row.created_at, course: titles.get(row.course_id) ?? "" }];
    }),
  };
}

/**
 * An admin acting on a learner's request about their testimonial: "withdraw-consent" keeps the words for
 * the team but stops them being published; "remove" deletes the words too. Both are recorded in the audit log.
 */
export async function changeTestimonial(adminUser: AppUser, feedbackId: string, change: "withdraw-consent" | "remove"): Promise<string> {
  const { data: row } = await admin().from("course_feedback").select("id, testimonial_ciphertext").eq("id", feedbackId).maybeSingle();
  if (!row?.testimonial_ciphertext) throw new Error("That testimonial was not found.");
  const update = change === "remove" ? { testimonial_ciphertext: null, testimonial_consent: false } : { testimonial_consent: false };
  const { error } = await admin().from("course_feedback").update(update).eq("id", feedbackId);
  if (error) throw internal(error, "Could not change the testimonial. Please try again.");
  await logIfFailed(
    admin().from("audit_log").insert({ actor_id: adminUser.id, action: change === "remove" ? "testimonial_removed" : "testimonial_consent_withdrawn", detail: { feedbackId } }),
    "Audit log",
  );
  return change === "remove" ? "Testimonial removed." : "It won't be published.";
}
