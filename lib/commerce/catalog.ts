/** Courses: the public catalogue, course editing and platform settings. */
import { type AppUser } from "../accounts";
import { admin, logIfFailed, must } from "../db";
import { internal } from "../errors";
import { cache } from "react";
import { assertRole, type Course, courseById, type Landing, publicCourse } from "./shared";

export async function listPublishedCourses() {
  const { data, error } = await admin().from("courses").select("*").eq("published", true).order("title");
  if (error) throw internal(error);
  return (data as Course[]).map(publicCourse);
}

// Cached per request: the course page and its metadata both ask.
export const getPublishedCourse = cache(async (slug: string) => {
  const { data } = await admin().from("courses").select("*").eq("slug", slug).eq("published", true).maybeSingle();
  return data ? publicCourse(data as Course) : null;
});

/** The refund admin fee, kept from every refund on top of the months used. Set in the admin profile section. */
export async function refundAdminFeeCents(): Promise<number> {
  const { data } = await admin().from("platform_settings").select("refund_admin_fee_cents").eq("id", 1).maybeSingle();
  return (data?.refund_admin_fee_cents as number | undefined) ?? 0;
}

export async function saveRefundAdminFee(user: AppUser, cents: number): Promise<void> {
  assertRole(user, "admin");
  if (!Number.isInteger(cents) || cents < 0 || cents > 10_000_000) throw new Error("Enter a fee from R0 to R100 000.");
  const { error } = await admin().from("platform_settings").update({ refund_admin_fee_cents: cents }).eq("id", 1);
  if (error) throw internal(error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "refund_admin_fee", detail: { cents } }), "Audit log");
}

/**
 * The most progress (in %) at which a student can still ask for a refund. Set in the admin profile
 * section; 100 means only a completed course can't be refunded.
 */
export async function refundMaxProgressPercent(): Promise<number> {
  const { data, error } = await admin().from("platform_settings").select("refund_max_progress_percent").eq("id", 1).maybeSingle();
  if (error) throw internal(error);
  return data?.refund_max_progress_percent ?? 100;
}

export async function saveRefundMaxProgress(user: AppUser, percent: number): Promise<string> {
  assertRole(user, "admin");
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) throw new Error("Enter a whole percentage from 0 to 100.");
  const { error } = await admin().from("platform_settings").update({ refund_max_progress_percent: percent }).eq("id", 1);
  if (error) throw internal(error, "Could not save the refund limit");
  await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "refund_max_progress", detail: { percent } }), "Audit log");
  return percent >= 100
    ? "Saved. Students can ask for a refund until they complete a course."
    : `Saved. Students can't ask for a refund once they're past ${percent}% of a course.`;
}

/**
 * Whether students can ask for refunds (platform_settings.refunds_enabled, switched in the admin
 * profile). Off, the "Request a refund" button shows nowhere and requests are refused.
 * Requests made before it was switched off can still be processed.
 */
export async function refundsEnabled(): Promise<boolean> {
  const { data, error } = await admin().from("platform_settings").select("refunds_enabled").eq("id", 1).maybeSingle();
  if (error) throw internal(error);
  return data?.refunds_enabled ?? true;
}

export async function saveRefundsEnabled(user: AppUser, enabled: boolean): Promise<string> {
  assertRole(user, "admin");
  const { error } = await admin().from("platform_settings").update({ refunds_enabled: enabled }).eq("id", 1);
  if (error) throw internal(error, "Could not save the refund setting");
  await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "refunds_enabled", detail: { enabled } }), "Audit log");
  return enabled ? "Refunds are on. Students can request them again." : "Refunds are off. The Request a refund button is hidden.";
}

export type CourseInput = {
  slug: string;
  title: string;
  summary: string;
  overview: string;
  accreditation: string;
  individualPriceCents: number;
  seatPriceCents: number;
  extensionPriceCents: number;
  accessMonths: number;
  additionalMonths: number;
  cpdPoints: number;
  talentlmsCourseId: string;
  published: boolean;
};

function courseColumns(input: CourseInput, landing: Landing) {
  return {
    slug: input.slug,
    title: input.title,
    summary: input.summary,
    landing,
    individual_price_cents: input.individualPriceCents,
    seat_price_cents: input.seatPriceCents,
    extension_price_cents: input.extensionPriceCents,
    access_months: input.accessMonths,
    additional_months: input.additionalMonths,
    cpd_points: input.cpdPoints,
    talentlms_course_id: input.talentlmsCourseId,
    published: input.published,
    updated_at: new Date().toISOString(),
  };
}

function courseWriteError(error: { code?: string; message: string }): Error {
  if (error.code === "23505") return new Error("Another course already uses that web address (slug). Choose a different one.");
  return internal(error, "Could not save the course.");
}

/** Creates a course and returns its id. Modules and testimonials start empty. */
export async function createCourse(input: CourseInput): Promise<string> {
  const landing: Landing = { overview: input.overview, accreditation: input.accreditation };
  const { data, error } = await admin().from("courses").insert(courseColumns(input, landing)).select("id").single();
  if (error) throw courseWriteError(error);
  return data.id as string;
}

/** Updates a course, keeping landing-page content (modules, testimonials) that this form does not edit. */
export async function saveCourse(input: CourseInput & { id: string }): Promise<void> {
  const course = await courseById(input.id);
  const landing: Landing = { ...(course.landing ?? {}), overview: input.overview, accreditation: input.accreditation };
  const { error } = await admin().from("courses").update(courseColumns(input, landing)).eq("id", input.id);
  if (error) throw courseWriteError(error);
}

export async function saveSettings(input: { seatHoldMonths: number; clearingCode: string; salesTaxType?: string }): Promise<void> {
  await must(
    admin().from("platform_settings").update({
      seat_hold_months: input.seatHoldMonths,
      xero_clearing_account_code: input.clearingCode,
    }).eq("id", 1),
    "Could not save the settings",
  );
  if (input.salesTaxType) {
    await must(admin().from("xero_connections").update({ sales_tax_type: input.salesTaxType }).eq("id", 1), "Could not save the settings");
  }
}
