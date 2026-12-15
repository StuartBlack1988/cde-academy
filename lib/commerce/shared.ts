/** Types and small helpers the commerce modules share. */
import { type AccessSnapshot } from "../access";
import { type AppUser, loadUser, type Role } from "../accounts";
import { emailHash } from "../crypto";
import { admin } from "../db";
import { internal } from "../errors";

export type Course = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  landing: Landing;
  individual_price_cents: number;
  seat_price_cents: number;
  extension_price_cents: number;
  access_months: number;
  /** Default extra months: an admin's free extension and the preselected paid extension length. */
  additional_months: number;
  refund_percent: number;
  talentlms_course_id: string;
  cpd_points: number;
  published: boolean;
};

export type Landing = {
  overview?: string;
  accreditation?: string;
  modules?: { title: string; presenter: string }[];
  testimonials?: { quote: string; name: string; role: string }[];
};

export type Order = {
  id: string;
  payer_user_id: string;
  organisation_id: string | null;
  course_id: string;
  type: string;
  quantity: number;
  unit_amount_cents: number;
  amount_cents: number;
  refund_percent: number;
  access_months: number | null;
  status: string;
  pf_payment_id: string | null;
  xero_invoice_id: string | null;
  provision_status: string;
  invoice_status: string;
  /** Failed tries since the last success or admin retry, and when the next may run (lib/retry.ts). */
  provision_failures: number;
  provision_retry_at: string | null;
  invoice_failures: number;
  invoice_retry_at: string | null;
  metadata: {
    enrolmentIds?: string[];
    months?: number;
    /** hold_extension: the seat purchases extended, and the seats they held when requested. */
    poolIds?: string[];
    unused?: number;
    waiting?: number;
    /**
     * individual_extension / org_extension: the learners whose access had already ended, and the
     * lapsed extension admin fee charged once for each of them (not refundable).
     */
    lapsedEnrolmentIds?: string[];
    lapsedFeeCents?: number;
    /** hold_extension: true when it reinstates holds that had already lapsed (the admins are emailed). */
    reinstatement?: boolean;
    /** manual_payment: what the payment was for, as it appears on the invoice. */
    description?: string;
  };
  /** Why provisioning or invoicing last failed; cleared when the step succeeds. */
  provision_error: string | null;
  invoice_error: string | null;
  /**
   * individual_enrolment paid while the payer was already enrolled on the course (e.g. two
   * checkouts open at once). Nothing is provisioned; an admin refunds or arranges it.
   */
  duplicate_of_enrolment: string | null;
  /** payfast, or how an admin-recorded payment arrived (eft, cash, other). */
  payment_method?: string;
  paid_at?: string | null;
  payment_reference?: string | null;
  note?: string | null;
};

export type Enrolment = {
  id: string;
  user_id: string;
  course_id: string;
  organisation_id: string | null;
  order_id: string | null;
  source: string;
  access_starts_at: string;
  access_ends_at: string;
  completed_at: string | null;
  talentlms_user_id: string | null;
  progress_percent: number;
  progress_synced_at: string | null;
  lms_status: "enrolled" | "missing" | "removed" | null;
  lms_enrolled_at: string | null;
  lms_time_spent_seconds: number | null;
  lms_access: "open" | "revoked";
  revoke_reason: "time_ended" | "completed" | "refunded" | "account_deleted" | null;
  /** The first time the student opened the course in TalentLMS; refunds count use from here. */
  first_opened_at: string | null;
};

export function publicCourse(course: Course) {
  return {
    slug: course.slug,
    title: course.title,
    summary: course.summary,
    landing: course.landing,
    individualPriceCents: course.individual_price_cents,
    seatPriceCents: course.seat_price_cents,
    extensionPriceCents: course.extension_price_cents,
    accessMonths: course.access_months,
    cpdPoints: course.cpd_points,
  };
}

export async function settings() {
  const { data, error } = await admin().from("platform_settings").select("*").eq("id", 1).single();
  if (error || !data) throw new Error("Platform settings are missing");
  return data as {
    seat_hold_months: number;
    xero_clearing_account_code: string;
    refund_admin_fee_cents: number;
    hold_extension_fee_cents: number;
    hold_reinstatement_fee_cents: number;
    hold_extension_months: number;
    lapsed_extension_fee_cents: number;
  };
}

export async function courseById(id: string): Promise<Course> {
  const { data, error } = await admin().from("courses").select("*").eq("id", id).single();
  if (error || !data) throw new Error("Course not found");
  return data as Course;
}

/** Loads the given courses in one query. `known` rows are reused instead of fetched again. */
export async function coursesById(ids: string[], known: Course[] = []): Promise<Map<string, Course>> {
  const map = new Map(known.map((course) => [course.id, course]));
  const missing = [...new Set(ids)].filter((id) => !map.has(id));
  if (missing.length) {
    const { data, error } = await admin().from("courses").select("*").in("id", missing);
    if (error) throw internal(error);
    for (const course of (data ?? []) as Course[]) map.set(course.id, course);
  }
  for (const id of ids) if (!map.has(id)) throw new Error("Course not found");
  return map;
}

/** The organisation's VAT number for Xero, only while it is marked VAT registered. */
export function orgVatNumber(org: Record<string, unknown> | null): string | undefined {
  return org?.vat_registered && org.vat_number ? (org.vat_number as string) : undefined;
}

export async function reloadOrder(id: string): Promise<Order> {
  const { data, error } = await admin().from("orders").select("*").eq("id", id).single();
  if (error || !data) throw new Error("Order not found");
  return data as Order;
}

export async function enrolmentFor(userId: string, courseId: string): Promise<Enrolment | null> {
  const { data } = await admin().from("enrolments").select("*").eq("user_id", userId).eq("course_id", courseId).maybeSingle();
  return (data as Enrolment | null) ?? null;
}

export function snapshot(enrolment: Enrolment, extensionWindowOpen: boolean): AccessSnapshot {
  return {
    lmsAccess: enrolment.lms_access,
    revokeReason: enrolment.revoke_reason,
    completedAt: enrolment.completed_at ? new Date(enrolment.completed_at) : null,
    accessEndsAt: new Date(enrolment.access_ends_at),
    extensionWindowOpen,
  };
}

export async function extensionOpen(enrolment: Enrolment): Promise<boolean> {
  if (!enrolment.completed_at) return false;
  if (new Date(enrolment.access_ends_at).getTime() <= Date.now()) return false;
  const { data } = await admin()
    .from("enrolment_extensions")
    .select("created_at")
    .eq("enrolment_id", enrolment.id)
    .gt("created_at", enrolment.completed_at)
    .limit(1);
  return Boolean(data && data.length > 0);
}

export async function loadByEmail(email: string): Promise<AppUser | null> {
  const { data } = await admin().from("profiles").select("id").eq("email_hash", emailHash(email)).maybeSingle();
  return data ? loadUser(data.id as string) : null;
}

export async function organisationName(id: string): Promise<string | undefined> {
  const { data } = await admin().from("organisations").select("name").eq("id", id).maybeSingle();
  return (data?.name as string | undefined) ?? undefined;
}

export const ORDER_KINDS: Record<string, string> = {
  individual_enrolment: "Individual enrolment",
  seat_purchase: "Organisational seat purchase",
  individual_extension: "Individual extension",
  org_extension: "Organisational extension",
  hold_extension: "Seat hold extension",
  manual_payment: "Payment",
};

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  return Promise.race([promise, new Promise<void>((resolve) => setTimeout(resolve, ms))]);
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

export function assertRole(user: AppUser, role: Role): void {
  if (!user.roles.includes(role)) throw new Error("You do not have access to this portal");
}

export function humaniseType(value: string): string {
  const text = value.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
