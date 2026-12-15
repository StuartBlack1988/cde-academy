import { addMonths, canExtend, decideAccess, enrolmentBlock, enrolledMessage, nextAccessEnd, nextHoldUntil, type AccessSnapshot } from "./access";
import { after } from "next/server";
import { cache } from "react";
import { assertOrgPermission, createProfile, loadUser, loadUsers, type AppUser, type Role } from "./accounts";
import { DEFAULT_NEW_ADMIN_PERMISSIONS, cleanPermissions, permissionsOnlyHeldBy, coverageProblem, type OrgPermission } from "./org-permissions";
export { permissionsOnlyHeldBy };
import { decryptString, emailHash, encryptString, hashToken, normaliseEmail, randomPassword, randomToken } from "./crypto";
import { admin, logIfFailed, must } from "./db";
import { internal } from "./errors";
import {
  clientAdminAddedEmail,
  noticeEmail,
  paymentReceivedEmail,
  refundDeclinedEmail,
  refundProcessedEmail,
  refundRequestAdminEmail,
  refundRequestedEmail,
  seatExtensionRequestEmail,
  seatInviteEmail,
} from "./emails";
import { sendMail } from "./mailer";
import { PayfastRefundRejected, payfastProcessUrl, payfastSignature, refundPayfastPayment, validateItnWithPayfast, zar, type PayfastFields } from "./payfast";
import { allocateRefund, monthsUsed, readSentRefunds, refundQuote, remainingRefunds, type RefundPart, type RefundQuote } from "./refund-math";
import { gaveUp, nextRetryAt, retryDue } from "./retry";
import { daysLeft, oldestSync, pace, sortRows, summarise, type ProgressReport, type ReportRow } from "./report";
import {
  enrolTalent,
  ensureTalentUser,
  removeFromTalentCourse,
  setTalentUserActive,
  talentConfigured,
  talentLoginUrl,
  talentProgress,
  talentUserState,
  type TalentSeatState,
} from "./talent";
import { createCreditNote, createPaidInvoice, upsertXeroContact } from "./xero";

type Course = {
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

type Order = {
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
    /** manual_payment: what the payment was for, as it appears on the invoice. */
    description?: string;
    /**
     * individual_enrolment paid while the payer was already enrolled on the course (e.g. two
     * checkouts open at once). Nothing is provisioned; an admin refunds or arranges it.
     */
    duplicateOfEnrolmentId?: string;
    provisionError?: string;
    invoiceError?: string;
  };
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

function publicCourse(course: Course) {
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

async function settings() {
  const { data, error } = await admin().from("platform_settings").select("*").eq("id", 1).single();
  if (error || !data) throw new Error("Platform settings are missing");
  return data as {
    seat_hold_months: number;
    xero_clearing_account_code: string;
    refund_admin_fee_cents: number;
    hold_extension_fee_cents: number;
    hold_extension_months: number;
  };
}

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

async function courseById(id: string): Promise<Course> {
  const { data, error } = await admin().from("courses").select("*").eq("id", id).single();
  if (error || !data) throw new Error("Course not found");
  return data as Course;
}

/** Loads the given courses in one query. `known` rows are reused instead of fetched again. */
async function coursesById(ids: string[], known: Course[] = []): Promise<Map<string, Course>> {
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

/** Keeps one checkout to a size a person would really buy; larger orders are arranged by EFT. */
export const MAX_SEATS_PER_ORDER = 1000;

export async function createCheckout(
  user: AppUser,
  input: {
    courseSlug: string;
    kind: "individual" | "seats" | "individual_extension" | "org_extension";
    quantity: number;
    enrolmentIds?: string[];
    months?: number;
  },
  origin: string,
) {
  if (!user.emailConfirmed) throw new Error("Confirm your email before paying. Use the link we sent you.");
  const { data: courseRow } = await admin().from("courses").select("*").eq("slug", input.courseSlug).maybeSingle();
  // An unpublished course is closed to new buyers, but people already on it can still extend.
  const isExtension = input.kind === "individual_extension" || input.kind === "org_extension";
  if (!courseRow || (!courseRow.published && !isExtension)) throw new Error("Course not found");
  const course = courseRow as Course;
  const months = input.months && input.months > 0 ? input.months : 1;
  let type = "individual_enrolment";
  let quantity = 1;
  let unit = course.individual_price_cents;
  let organisationId: string | null = null;
  const metadata: Order["metadata"] = {};

  if (input.kind === "individual") {
    await assertCanEnrol(user.id, null, course.id);
  } else if (input.kind === "seats") {
    assertOrgPermission(user, "buy_seats");
    if (!user.organisationId) throw new Error("Only an organisation admin can buy seats");
    quantity = input.quantity;
    if (quantity < 1) throw new Error("Choose at least one seat");
    if (quantity > MAX_SEATS_PER_ORDER) throw new Error(`Buy at most ${MAX_SEATS_PER_ORDER} seats at a time, or contact us for more.`);
    unit = course.seat_price_cents;
    type = "seat_purchase";
    organisationId = user.organisationId;
  } else if (input.kind === "individual_extension") {
    const enrolment = await ownIndividualEnrolment(user.id, input.enrolmentIds?.[0]);
    if (enrolment.course_id !== course.id) throw new Error("That enrolment is for a different course");
    if (!canExtend(snapshot(enrolment, false))) throw new Error("This enrolment cannot be extended");
    type = "individual_extension";
    quantity = months;
    unit = course.extension_price_cents;
    metadata.enrolmentIds = [enrolment.id];
    metadata.months = months;
  } else {
    assertOrgPermission(user, "buy_seats");
    if (!user.organisationId) throw new Error("Only an organisation admin can extend learners");
    const ids = input.enrolmentIds ?? [];
    if (ids.length === 0) throw new Error("Choose at least one learner");
    const { data: rows } = await admin().from("enrolments").select("*").in("id", ids).eq("organisation_id", user.organisationId);
    if (!rows || rows.length !== ids.length) throw new Error("One of those learners is not in your organisation");
    for (const row of rows as Enrolment[]) {
      if (row.course_id !== course.id) throw new Error("One of those learners is on a different course");
      if (!canExtend(snapshot(row, false))) throw new Error("A refunded learner cannot be extended");
    }
    type = "org_extension";
    quantity = ids.length * months;
    unit = course.extension_price_cents;
    organisationId = user.organisationId;
    metadata.enrolmentIds = ids;
    metadata.months = months;
  }

  const hold = await settings();
  const { data: order, error } = await admin()
    .from("orders")
    .insert({
      payer_user_id: user.id,
      organisation_id: organisationId,
      course_id: course.id,
      type,
      quantity,
      unit_amount_cents: unit,
      amount_cents: unit * quantity,
      refund_percent: course.refund_percent,
      access_months: type === "seat_purchase" || type === "individual_enrolment" ? course.access_months : null,
      metadata,
    })
    .select("*")
    .single();
  if (error || !order) throw internal(error, "Could not start checkout");
  const fields = checkoutFields(order as Order, course, user, origin);
  return { url: payfastProcessUrl(), fields, orderId: order.id, holdMonths: hold.seat_hold_months };
}

function checkoutFields(order: Order, course: Course, user: AppUser, origin: string, returnPath = "/student?paid=1"): PayfastFields {
  const fields: PayfastFields = {
    merchant_id: process.env.PAYFAST_MERCHANT_ID ?? "",
    merchant_key: process.env.PAYFAST_MERCHANT_KEY ?? "",
    return_url: `${origin}${returnPath}`,
    cancel_url: `${origin}/courses/${course.slug}?cancelled=1`,
    notify_url: `${origin}/api/payfast/itn`,
    name_first: user.name.split(" ")[0] ?? user.name,
    name_last: user.name.split(" ").slice(1).join(" ") || user.name,
    email_address: user.email,
    m_payment_id: order.id,
    amount: zar(order.amount_cents),
    item_name: course.title.slice(0, 100),
    item_description: order.type.replaceAll("_", " ").slice(0, 255),
    custom_str1: order.id,
  };
  fields.signature = payfastSignature(fields, process.env.PAYFAST_PASSPHRASE ?? "");
  return fields;
}

export async function handleItn(rawBody: string): Promise<void> {
  const fields: PayfastFields = {};
  for (const [key, value] of new URLSearchParams(rawBody).entries()) fields[key] = value;
  const expected = payfastSignature(fields, process.env.PAYFAST_PASSPHRASE ?? "");
  if (!fields.signature || fields.signature !== expected) throw new Error("Invalid Payfast signature");
  // Defence in depth: the notification must be for this merchant account.
  const merchantId = process.env.PAYFAST_MERCHANT_ID;
  if (!merchantId || fields.merchant_id !== merchantId) throw new Error("Payfast merchant ID does not match");
  const valid = await validateItnWithPayfast(rawBody);
  if (!valid) throw new Error("Payfast did not validate the notification");
  if (fields.payment_status !== "COMPLETE") return;
  const { data: order } = await admin().from("orders").select("*").eq("id", fields.m_payment_id).maybeSingle();
  if (!order) throw new Error("Order not found");
  const row = order as Order;
  if (zar(row.amount_cents) !== Number(fields.amount_gross).toFixed(2)) {
    throw new Error("Amount does not match the order");
  }
  if (row.status === "paid") return;
  const { error } = await admin()
    .from("orders")
    .update({ status: "paid", pf_payment_id: fields.pf_payment_id })
    .eq("id", row.id)
    .eq("status", "pending");
  if (error) {
    if (error.code === "23505") return;
    throw internal(error);
  }
}

// No longer than a function may run (maxDuration 300 on every route that runs the worker), so a
// run that was cut off frees the lock in time for the next 10-minute cron.
const QUEUE_LEASE_SECONDS = 5 * 60;
const QUEUE_MAX_PASSES = 5;

async function queueRpc<T>(name: string, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await admin().rpc(name, params);
  if (error) throw internal({ message: `${name} failed: ${error.message}` });
  return data as T;
}

const renewQueueLease = (newPass = false) =>
  queueRpc<void>("queue_renew", { p_seconds: QUEUE_LEASE_SECONDS, p_new_pass: newPass });

/**
 * Runs the background work with at most one run at a time. A Payfast notification
 * or the cron that arrives during a run asks that run for another pass, so new
 * paid orders are not left waiting for the next cron.
 */
export async function processQueues(): Promise<void> {
  const tryLock = () => queueRpc<boolean>("queue_try_lock", { p_seconds: QUEUE_LEASE_SECONDS });
  if (!(await tryLock())) {
    await queueRpc<void>("queue_request_rerun", {});
    // The holder may have released between the two calls. If so, take over.
    if (!(await tryLock())) return;
  }
  let released = false;
  try {
    for (let pass = 0; pass < QUEUE_MAX_PASSES; pass++) {
      if (pass > 0) await renewQueueLease(true);
      await runQueuePass();
      if (await queueRpc<boolean>("queue_unlock", { p_force: false })) {
        released = true;
        return;
      }
    }
  } finally {
    if (!released) await queueRpc<boolean>("queue_unlock", { p_force: true });
  }
}

/**
 * Runs `work` while holding the background-worker lock, so it never races order
 * provisioning or revocations. Waits up to `waitMs` for a running pass to finish.
 * A payment that arrived meanwhile asked for a rerun; that pass runs afterwards.
 */
export async function withQueueLock<T>(work: (renew: () => Promise<void>) => Promise<T>, waitMs = 90_000): Promise<T> {
  const deadline = Date.now() + waitMs;
  while (!(await queueRpc<boolean>("queue_try_lock", { p_seconds: QUEUE_LEASE_SECONDS }))) {
    if (Date.now() > deadline) {
      throw new Error("The background worker was busy with orders for over a minute, so the sync could not start.");
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  try {
    return await work(() => renewQueueLease());
  } finally {
    const released = await queueRpc<boolean>("queue_unlock", { p_force: false }).catch(() => false);
    if (!released) {
      await queueRpc<boolean>("queue_unlock", { p_force: true }).catch(() => false);
      after(() => processQueues().catch((error) => console.error("Queue rerun after sync failed", error)));
    }
  }
}

async function runQueuePass(): Promise<void> {
  const { data: orders } = await admin()
    .from("orders")
    .select("*")
    .eq("status", "paid")
    .or("provision_status.neq.complete,invoice_status.neq.complete");
  const now = new Date();
  for (const order of (orders ?? []) as Order[]) {
    // A duplicate purchase waits for an admin; retrying it would change nothing.
    const provisionDue =
      !order.metadata.duplicateOfEnrolmentId &&
      retryDue({ status: order.provision_status, failures: order.provision_failures, retryAt: order.provision_retry_at }, now);
    const invoiceDue = retryDue({ status: order.invoice_status, failures: order.invoice_failures, retryAt: order.invoice_retry_at }, now);
    if (!provisionDue && !invoiceDue) continue;
    await renewQueueLease();
    if (provisionDue) {
      try {
        await provisionOrder(order);
        await must(admin().from("orders").update({ provision_status: "complete", provision_failures: 0, provision_retry_at: null }).eq("id", order.id));
      } catch (error) {
        const duplicate = error instanceof DuplicatePurchase;
        // Kept on `order` too, so an invoicing failure below doesn't write over it.
        order.metadata = duplicate
          ? { ...order.metadata, duplicateOfEnrolmentId: error.enrolmentId, provisionError: error.message }
          : { ...order.metadata, provisionError: messageOf(error) };
        // A duplicate isn't retried at all, so it doesn't count towards giving up.
        const failures = duplicate ? order.provision_failures : order.provision_failures + 1;
        await logIfFailed(
          admin()
            .from("orders")
            .update({
              provision_status: "failed",
              metadata: order.metadata,
              provision_failures: failures,
              provision_retry_at: nextRetryAt(failures, new Date())?.toISOString() ?? null,
            })
            .eq("id", order.id),
          `Recording provisioning failure on order ${order.id}`,
        );
        if (duplicate) await notifyDuplicatePurchase(order, error.message);
        else if (gaveUp(failures)) await notifyGaveUp(order, "Setting up access", messageOf(error), failures);
      }
    }
    if (invoiceDue) {
      try {
        await invoiceOrder(order);
      } catch (error) {
        const failures = order.invoice_failures + 1;
        await logIfFailed(
          admin()
            .from("orders")
            .update({
              invoice_status: "failed",
              metadata: { ...order.metadata, invoiceError: messageOf(error) },
              invoice_failures: failures,
              invoice_retry_at: nextRetryAt(failures, new Date())?.toISOString() ?? null,
            })
            .eq("id", order.id),
          `Recording invoicing failure on order ${order.id}`,
        );
        if (gaveUp(failures)) await notifyGaveUp(order, "Invoicing in Xero", messageOf(error), failures);
      }
    }
  }
  await renewQueueLease();
  await retryPendingLms();
  await renewQueueLease();
  await lapseInvites();
  await renewQueueLease();
  await revokeDue();
  await renewQueueLease();
  await retryCredits();
  await renewQueueLease();
  await recordOrderRefundCredits();
}

/** Open enrolments that never got TalentLMS access, e.g. a seat accepted while TalentLMS was down. */
async function retryPendingLms(): Promise<void> {
  const { data } = await admin().from("enrolments").select("*").eq("lms_access", "open").is("talentlms_user_id", null);
  for (const row of (data ?? []) as Enrolment[]) {
    const person = await loadUser(row.user_id);
    if (!person) continue;
    try {
      await ensureLms(row, person.email, person.name);
    } catch {
      // Still shows as "being prepared". The next run tries again.
    }
  }
}

async function provisionOrder(order: Order): Promise<void> {
  const fresh = await reloadOrder(order.id);
  if (fresh.provision_status === "complete") return;
  if (fresh.type === "seat_purchase") {
    const { data: existing } = await admin().from("seat_pools").select("id").eq("order_id", fresh.id).maybeSingle();
    if (!existing) {
      const config = await settings();
      const { error } = await admin().from("seat_pools").insert({
        organisation_id: fresh.organisation_id,
        course_id: fresh.course_id,
        order_id: fresh.id,
        seats_purchased: fresh.quantity,
        seats_left: fresh.quantity,
        access_months: fresh.access_months,
        hold_until: addMonths(new Date(), config.seat_hold_months).toISOString(),
      });
      // 23505: a parallel run already created this order's pool (seat_pools_order_once).
      if (error && error.code !== "23505") throw internal(error, "Could not create the seats");
    }
    return;
  }
  if (fresh.type === "individual_enrolment") {
    const payer = await loadUser(fresh.payer_user_id);
    if (!payer) throw new Error("Payer not found");
    let enrolment = await enrolmentFor(payer.id, fresh.course_id);
    // Enrolled before this payment (two checkouts opened at once, or a seat taken meanwhile):
    // the money bought nothing, so it goes to an admin instead of being silently absorbed.
    if (enrolment && enrolment.order_id !== fresh.id) throw new DuplicatePurchase(enrolment.id, payer.name);
    if (!enrolment) {
      const now = new Date();
      const { data, error } = await admin()
        .from("enrolments")
        .insert({
          user_id: payer.id,
          course_id: fresh.course_id,
          order_id: fresh.id,
          source: "individual",
          access_starts_at: now.toISOString(),
          access_ends_at: addMonths(now, fresh.access_months ?? 1).toISOString(),
        })
        .select("*")
        .single();
      if (error || !data) throw internal(error, "Could not enrol");
      enrolment = data as Enrolment;
    }
    await ensureLms(enrolment, payer.email, payer.name);
    return;
  }
  if (fresh.type === "hold_extension") {
    await applyHoldExtension(fresh);
    return;
  }
  // A payment recorded by an admin for something custom: nothing to set up.
  if (fresh.type === "manual_payment") return;
  const ids = fresh.metadata.enrolmentIds ?? [];
  const months = fresh.metadata.months ?? 1;
  for (const id of ids) {
    await applyExtension(id, months, "payfast", fresh.id, fresh.payer_user_id);
  }
}

/** An individual enrolment paid for by someone already enrolled on the course. */
class DuplicatePurchase extends Error {
  constructor(
    readonly enrolmentId: string,
    payerName: string,
  ) {
    super(`${payerName} was already enrolled on this course when this payment arrived, so it gave them nothing. Refund it (Record refund) or arrange it with them.`);
    this.name = "DuplicatePurchase";
  }
}

/** Tells the admins once, when the worker first finds a duplicate purchase. */
async function notifyDuplicatePurchase(order: Order, message: string): Promise<void> {
  try {
    const course = await courseById(order.course_id);
    const { systemNotificationRecipients } = await import("./profile");
    const base = process.env.APP_URL?.trim().replace(/\/$/, "");
    const detail = `Order ${order.id} for ${course.title} (R${zar(order.amount_cents)}): ${message}`;
    for (const to of await systemNotificationRecipients()) {
      await sendMail({
        to,
        ...noticeEmail({
          subject: "Payment for a course the person already has",
          heading: "Duplicate course payment",
          message: base ? `${detail} See ${base}/admin?tab=billing.` : detail,
          origin: base,
        }),
      });
    }
  } catch (error) {
    console.error(`Duplicate purchase email for order ${order.id} failed`, error);
  }
}

/** For the admin Orders table: when a failed step is tried next, and whether Retry applies. */
function retryState(order: Order): { retryNote: string | null; canRetry: boolean } {
  if (order.status !== "paid") return { retryNote: null, canRetry: false };
  const steps = [
    !order.metadata?.duplicateOfEnrolmentId && order.provision_status === "failed"
      ? { failures: order.provision_failures ?? 0, retryAt: order.provision_retry_at ?? null }
      : null,
    order.invoice_status === "failed" ? { failures: order.invoice_failures ?? 0, retryAt: order.invoice_retry_at ?? null } : null,
  ].filter((step): step is { failures: number; retryAt: string | null } => step !== null);
  if (steps.length === 0) return { retryNote: null, canRetry: false };
  const stopped = steps.find((step) => gaveUp(step.failures));
  if (stopped) return { retryNote: `Stopped retrying after ${stopped.failures} tries.`, canRetry: true };
  const tries = Math.max(...steps.map((step) => step.failures));
  const next = steps.map((step) => step.retryAt).filter((at): at is string => Boolean(at)).sort()[0];
  if (tries === 0 || !next) return { retryNote: "Tried again on the next run.", canRetry: true };
  const when = new Date(next).toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return { retryNote: `Failed ${tries} ${tries === 1 ? "time" : "times"}; next try ${when}.`, canRetry: true };
}

/** Tells the admins once, when the worker stops retrying an order step. */
async function notifyGaveUp(order: Order, step: string, problem: string, failures: number): Promise<void> {
  try {
    const course = await courseById(order.course_id);
    const { systemNotificationRecipients } = await import("./profile");
    const base = process.env.APP_URL?.trim().replace(/\/$/, "");
    const detail = `${step} for order ${order.id} (${course.title}, R${zar(order.amount_cents)}) failed ${failures} times, so it is no longer retried automatically. Last error: ${problem}. Fix the cause, then use Retry on the order.`;
    for (const to of await systemNotificationRecipients()) {
      await sendMail({
        to,
        ...noticeEmail({
          subject: "An order needs attention",
          heading: "Order stopped retrying",
          message: base ? `${detail} See ${base}/admin?tab=billing.` : detail,
          origin: base,
        }),
      });
    }
  } catch (error) {
    console.error(`Gave-up email for order ${order.id} failed`, error);
  }
}

/**
 * Billing → Retry: starts an order's failed steps again now, with a fresh count of tries.
 * A duplicate purchase's access is left alone; only its invoice is retried.
 */
export async function retryOrder(actor: AppUser, orderId: string): Promise<void> {
  assertRole(actor, "admin");
  const order = await reloadOrder(orderId);
  if (order.status !== "paid") throw new Error("Only a paid order can be retried.");
  const update: Record<string, unknown> = {};
  if (order.provision_status !== "complete" && !order.metadata.duplicateOfEnrolmentId) {
    Object.assign(update, { provision_failures: 0, provision_retry_at: null });
  }
  if (order.invoice_status !== "complete") Object.assign(update, { invoice_failures: 0, invoice_retry_at: null });
  if (Object.keys(update).length === 0) throw new Error("There is nothing left to retry on this order.");
  await must(admin().from("orders").update(update).eq("id", order.id), "Could not retry the order");
  await logIfFailed(admin().from("audit_log").insert({ actor_id: actor.id, action: "order_retried", detail: { orderId: order.id, ...update } }), "Audit log");
}

async function ensureLms(enrolment: Enrolment, email: string, name: string): Promise<void> {
  const course = await courseById(enrolment.course_id);
  const talentId = await ensureTalentUser({ email, name, existingId: enrolment.talentlms_user_id });
  await enrolTalent(talentId, course.talentlms_course_id);
  await setTalentUserActive(talentId, true);
  await must(
    admin().from("enrolments").update({ talentlms_user_id: talentId, lms_access: "open", revoke_reason: null, lms_status: "enrolled" }).eq("id", enrolment.id),
  );
}

async function applyExtension(
  enrolmentId: string,
  months: number,
  source: "payfast" | "admin",
  orderId: string | null,
  actorId: string,
): Promise<void> {
  const { data } = await admin().from("enrolments").select("*").eq("id", enrolmentId).single();
  if (!data) throw new Error("Enrolment not found");
  const enrolment = data as Enrolment;
  if (!canExtend(snapshot(enrolment, false))) throw new Error("This enrolment cannot be extended");
  const end = nextAccessEnd(new Date(enrolment.access_ends_at), months, new Date());
  // One transaction: moves the end date and records the extension. A retried order
  // that already extended this enrolment returns false and changes nothing.
  const { data: applied, error } = await admin().rpc("apply_extension", {
    p_enrolment: enrolment.id,
    p_months: months,
    p_source: source,
    p_order: orderId,
    p_actor: actorId,
    p_expected_end: enrolment.access_ends_at,
    p_new_end: end.toISOString(),
  });
  if (error) throw internal(error);
  if (applied && source === "admin") {
    await logIfFailed(
      admin().from("audit_log").insert({
        actor_id: actorId,
        action: "free_months",
        detail: { enrolmentId, months },
      }),
      "Audit log",
    );
  }
  // Runs on a retry too, in case TalentLMS failed after the extension was saved.
  const person = await loadUser(enrolment.user_id);
  if (person) await ensureLms(enrolment, person.email, person.name);
}

/** The organisation's VAT number for Xero, only while it is marked VAT registered. */
function orgVatNumber(org: Record<string, unknown> | null): string | undefined {
  return org?.vat_registered && org.vat_number ? (org.vat_number as string) : undefined;
}

async function invoiceOrder(order: Order): Promise<void> {
  const fresh = await reloadOrder(order.id);
  if (fresh.invoice_status === "complete") return;
  const payer = await loadUser(fresh.payer_user_id);
  if (!payer) throw new Error("Payer not found");
  const course = await courseById(fresh.course_id);
  let to = payer.email;
  let contactName = payer.name;
  let taxNumber: string | undefined;
  if (fresh.organisation_id) {
    const { data: org } = await admin().from("organisations").select("*").eq("id", fresh.organisation_id).single();
    if (org?.billing_email_ciphertext) {
      to = decryptString(org.billing_email_ciphertext as string);
      contactName = org.name as string;
    }
    taxNumber = orgVatNumber(org);
  }
  const contactId = await upsertXeroContact(contactName, to, taxNumber);
  if (fresh.organisation_id) {
    await logIfFailed(admin().from("organisations").update({ xero_contact_id: contactId }).eq("id", fresh.organisation_id), "Saving the Xero contact");
  }
  const manual = (fresh.payment_method ?? "payfast") !== "payfast";
  const description =
    fresh.type === "manual_payment"
      ? `${fresh.metadata.description ?? "Payment"}${course ? ` (${course.title})` : ""}`
      : fresh.type === "hold_extension"
        ? `Seat hold extension, ${fresh.metadata.months ?? 1} months: ${course.title}`
        : `${course.title} (${fresh.type.replaceAll("_", " ")}${manual && fresh.type === "seat_purchase" ? `, ${fresh.quantity} seats` : ""})`;
  const invoice = await createPaidInvoice({
    contactId,
    description,
    // An admin-recorded payment is invoiced as one line for the amount actually agreed and received.
    quantity: manual ? 1 : fresh.quantity,
    unitAmount: (manual ? fresh.amount_cents : fresh.unit_amount_cents) / 100,
    reference: fresh.id,
    payment: manual
      ? { via: "bank", date: fresh.paid_at ?? undefined, reference: fresh.payment_reference ?? undefined }
      : { via: "payfast" },
  });
  // If this fails the next run finds the invoice in Xero by its reference instead of making another.
  await must(
    admin().from("orders").update({ invoice_status: "complete", xero_invoice_id: invoice.invoiceId, invoice_failures: 0, invoice_retry_at: null }).eq("id", fresh.id),
  );
  await sendMail({
    to,
    ...paymentReceivedEmail({
      courseTitle: course.title,
      orderType: fresh.type,
      quantity: fresh.quantity,
      amountCents: fresh.amount_cents,
      invoiceAttached: Boolean(invoice.pdfBase64),
      forOrganisation: Boolean(fresh.organisation_id),
    }),
    attachments: invoice.pdfBase64 ? [{ filename: "invoice.pdf", content: invoice.pdfBase64 }] : undefined,
  });
}

async function reloadOrder(id: string): Promise<Order> {
  const { data, error } = await admin().from("orders").select("*").eq("id", id).single();
  if (error || !data) throw new Error("Order not found");
  return data as Order;
}

async function enrolmentFor(userId: string, courseId: string): Promise<Enrolment | null> {
  const { data } = await admin().from("enrolments").select("*").eq("user_id", userId).eq("course_id", courseId).maybeSingle();
  return (data as Enrolment | null) ?? null;
}

async function assertCanEnrol(userId: string | null, email: string | null, courseId: string): Promise<void> {
  if (userId) {
    const existing = await enrolmentFor(userId, courseId);
    if (existing) throw new Error(enrolledMessage(new Date(existing.access_ends_at).getTime() <= Date.now() || existing.lms_access === "revoked"));
  }
  if (email) {
    const { data: invite } = await admin()
      .from("seat_assignments")
      .select("id")
      .eq("email_hash", emailHash(email))
      .eq("course_id", courseId)
      .eq("status", "invited")
      .maybeSingle();
    if (enrolmentBlock({ alreadyEnrolled: false, openInvite: Boolean(invite) }) === "invited") {
      throw new Error("This person already has an invite for the course.");
    }
  }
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

async function ownIndividualEnrolment(userId: string, enrolmentId?: string): Promise<Enrolment> {
  if (!enrolmentId) throw new Error("Choose a course to extend");
  const enrolment = await enrolmentVisibleToStudent(userId, enrolmentId);
  if (enrolment.source !== "individual") throw new Error("Ask your organisation to extend this course");
  return enrolment;
}

export async function studentPortal(user: AppUser) {
  // TalentLMS is slow. Give the progress refresh a moment so fresh numbers usually show,
  // but never hold the page for it: whatever is left finishes after the response.
  const sync = syncLearner(user.id).catch((error) => console.error("Learner progress sync failed", error));
  const settled = await Promise.race([sync.then(() => true), new Promise<false>((resolve) => setTimeout(() => resolve(false), SYNC_WAIT_MS))]);
  if (!settled) after(() => sync);
  const { data } = await admin().from("enrolments").select("*").eq("user_id", user.id);
  const rows = (data ?? []) as Enrolment[];
  const orgIds = [...new Set(rows.map((row) => row.organisation_id).filter((id): id is string => Boolean(id)))];
  const [{ data: published }, { data: openInvites }, { data: orgs }] = await Promise.all([
    admin().from("courses").select("*").eq("published", true).order("title"),
    admin().from("seat_assignments").select("course_id").eq("email_hash", emailHash(normaliseEmail(user.email))).eq("status", "invited"),
    orgIds.length ? admin().from("organisations").select("id, name").in("id", orgIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  const courses = await coursesById(rows.map((row) => row.course_id), (published ?? []) as Course[]);
  // Courses to offer: published, and never a seat for this person (no enrolment, no open invite).
  const taken = new Set([...rows.map((row) => row.course_id), ...(openInvites ?? []).map((invite) => invite.course_id as string)]);
  const available = ((published ?? []) as Course[])
    .filter((course) => !taken.has(course.id))
    .map((course) => publicCourse(course));
  const orgName = new Map((orgs ?? []).map((org) => [org.id as string, org.name as string]));
  const live = await liveLmsStatus(rows, courses, PORTAL_TALENT_WAIT_MS);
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
        additionalMonths: course.additional_months,
        ...refund,
      };
    }),
  );
  return { name: user.name, roles: user.roles, emailConfirmed: user.emailConfirmed, enrolments, available };
}

const SYNC_WAIT_MS = 1500;
const PORTAL_TALENT_WAIT_MS = 4000;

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

/**
 * Only a student who bought the course for themselves can ask for a refund, from their own
 * portal. Organisation seats are not refundable here.
 */
function selfPaid(user: AppUser, enrolment: Enrolment): boolean {
  return enrolment.source === "individual" && enrolment.user_id === user.id && Boolean(enrolment.order_id);
}

/** A finished course (completed, or at 100%) can no longer be refunded. */
function courseFinished(enrolment: Enrolment): boolean {
  return Boolean(enrolment.completed_at) || enrolment.progress_percent >= 100;
}

async function refundOffer(user: AppUser, enrolment: Enrolment) {
  const empty = { canRefund: false, refundStatus: null as string | null };
  if (!selfPaid(user, enrolment) || enrolment.revoke_reason === "refunded") return empty;
  const { data: existing } = await admin().from("refund_requests").select("status").eq("enrolment_id", enrolment.id).maybeSingle();
  if (existing) return { ...empty, refundStatus: existing.status as string };
  if (courseFinished(enrolment)) return empty;
  return { canRefund: true, refundStatus: null };
}

async function refundPartsFor(payerId: string, enrolment: Enrolment): Promise<RefundPart[]> {
  if (!enrolment.order_id) return [];
  const [order, { data: extensions }] = await Promise.all([
    reloadOrder(enrolment.order_id),
    admin().from("enrolment_extensions").select("order_id").eq("enrolment_id", enrolment.id).eq("source", "payfast"),
  ]);
  if (order.payer_user_id !== payerId || order.status !== "paid" || !order.pf_payment_id) return [];
  const parts: RefundPart[] = [{ pfPaymentId: order.pf_payment_id, shareCents: order.unit_amount_cents }];
  const extensionIds = (extensions ?? []).map((row) => row.order_id as string | null).filter((id): id is string => Boolean(id));
  const { data: extraRows } = extensionIds.length
    ? await admin().from("orders").select("*").in("id", extensionIds)
    : { data: [] };
  const extras = new Map(((extraRows ?? []) as Order[]).map((row) => [row.id, row]));
  for (const id of extensionIds) {
    const extra = extras.get(id);
    if (!extra) throw new Error("Order not found");
    if (extra.payer_user_id !== payerId || !extra.pf_payment_id) continue;
    const people = extra.metadata.enrolmentIds?.length || 1;
    parts.push({ pfPaymentId: extra.pf_payment_id, shareCents: Math.round(extra.amount_cents / people) });
  }
  return parts;
}

/** When use started: the first time the course was opened, or the start of access if it shows progress from before this was recorded. */
function usageStart(enrolment: Enrolment): Date | null {
  if (enrolment.first_opened_at) return new Date(enrolment.first_opened_at);
  if (enrolment.progress_percent > 0 || enrolment.completed_at) return new Date(enrolment.access_starts_at);
  return null;
}

export type RefundOffer = RefundQuote & { enrolmentId: string; courseTitle: string; usageStartedAt: string | null };

/** What a student can be refunded right now, worked out the same way the request will be. */
export async function refundQuoteFor(user: AppUser, enrolmentId: string): Promise<RefundOffer> {
  const { data } = await admin().from("enrolments").select("*").eq("id", enrolmentId).maybeSingle();
  if (!data) throw new Error("Enrolment not found");
  const enrolment = data as Enrolment;
  if (!selfPaid(user, enrolment)) throw new Error("Only courses you bought yourself can be refunded here.");
  if (enrolment.revoke_reason === "refunded") throw new Error("This course was already refunded.");
  if (courseFinished(enrolment)) throw new Error("A course you have completed can't be refunded.");
  const [course, parts, adminFee] = await Promise.all([courseById(enrolment.course_id), refundPartsFor(user.id, enrolment), refundAdminFeeCents()]);
  if (parts.length === 0) throw new Error("We could not find your payment for this course.");
  const start = usageStart(enrolment);
  const quote = refundQuote({
    paidCents: parts.reduce((sum, part) => sum + part.shareCents, 0),
    adminFeeCents: adminFee,
    monthPriceCents: course.extension_price_cents,
    monthsUsed: monthsUsed(start, new Date()),
  });
  return { ...quote, enrolmentId: enrolment.id, courseTitle: course.title, usageStartedAt: start?.toISOString() ?? null };
}

export async function requestRefund(user: AppUser, enrolmentId: string, origin: string): Promise<RefundOffer> {
  const quote = await refundQuoteFor(user, enrolmentId);
  if (quote.refundableCents <= 0) throw new Error("There is nothing left to refund on this course.");
  const { error } = await admin().from("refund_requests").insert({
    payer_user_id: user.id,
    enrolment_id: enrolmentId,
    amount_cents: quote.refundableCents,
    quote,
  });
  if (error) throw new Error("You have already asked for a refund on this course.");
  // The request is saved; failed emails must not tell the person it failed.
  await sendMail({ to: user.email, ...refundRequestedEmail({ amountCents: quote.refundableCents }) }).catch((mailError) =>
    console.error("Refund request email failed", mailError),
  );
  const { systemNotificationRecipients } = await import("./profile");
  const url = `${(process.env.APP_URL || origin).replace(/\/$/, "")}/admin?tab=billing#refunds`;
  for (const to of await systemNotificationRecipients().catch(() => [] as string[])) {
    await sendMail({ to, ...refundRequestAdminEmail({ learner: user.name, email: user.email, quote, url }) }).catch((mailError) =>
      console.error("Refund request admin email failed", mailError),
    );
  }
  return quote;
}

const REFUND_STALE_MS = 10 * 60 * 1000;

/**
 * A Payfast refund that was sent but whose result isn't saved (refund_requests.payfast_check).
 * Set before each Payfast call and cleared once the result is saved; while it is set the request
 * is not processed again until an admin has checked Payfast, so nobody is refunded twice.
 */
export type PayfastCheck = {
  pfPaymentId: string;
  amountCents: number;
  startedAt: string;
  /** Payfast's refund id, when Payfast confirmed the refund but saving it failed. */
  refundId?: string;
  /** What went wrong, for the admin. */
  problem?: string;
};

/** What an admin found in Payfast for a refund whose result wasn't known. */
export type PayfastOutcome = "sent" | "not_sent";

export async function decideRefund(
  adminUser: AppUser,
  requestId: string,
  action: "process" | "decline",
  payfastOutcome?: PayfastOutcome,
): Promise<void> {
  if (!adminUser.roles.includes("admin")) throw new Error("Admin only");
  const { data } = await admin().from("refund_requests").select("*").eq("id", requestId).single();
  if (!data) throw new Error("Refund request not found");
  if (data.status === "processed") return;
  const payer = await loadUser(data.payer_user_id as string);
  if (!payer) throw new Error("Payer not found");
  if (data.status === "declined") throw new Error("This refund was already declined");
  const check = (data.payfast_check ?? null) as PayfastCheck | null;
  if (action === "decline") {
    const declined = await admin()
      .from("refund_requests")
      .update({ status: "declined", resolved_at: new Date().toISOString() })
      .eq("id", requestId)
      .eq("status", "requested")
      .select("id");
    if (!declined.data?.length) throw new Error("This refund is being processed and can no longer be declined");
    await sendMail({ to: payer.email, ...refundDeclinedEmail() }).catch((error) =>
      console.error("Refund declined email failed", error),
    );
    return;
  }
  if (check && !payfastOutcome) {
    throw new Error(
      `Check Payfast first: the refund of R${zar(check.amountCents)} on payment ${check.pfPaymentId} may already have gone through. Then say whether it did.`,
    );
  }
  const { data: enrolmentRow } = await admin().from("enrolments").select("*").eq("id", data.enrolment_id).single();
  const enrolment = enrolmentRow as Enrolment;
  const parts = await refundPartsFor(payer.id, enrolment);

  const now = new Date().toISOString();
  let claimed;
  if (check) {
    // The admin has looked in Payfast. Clearing the check claims the request, so a second
    // admin answering at the same time finds it gone. "sent" records that refund as done.
    const before = readSentRefunds(data.payfast_refund_ids).sent;
    const confirmed =
      payfastOutcome === "sent"
        ? [...before, { pfPaymentId: check.pfPaymentId, amountCents: check.amountCents, refundId: check.refundId ?? "confirmed in Payfast by an admin" }]
        : before;
    claimed = await admin()
      .from("refund_requests")
      .update({ status: "processing", processing_started_at: now, payfast_check: null, payfast_refund_ids: confirmed })
      .eq("id", requestId)
      .eq("status", "processing")
      .not("payfast_check", "is", null)
      .select("*");
    if (!claimed.error && claimed.data?.length) {
      await logIfFailed(
        admin().from("audit_log").insert({ actor_id: adminUser.id, action: "refund_payfast_checked", detail: { requestId, outcome: payfastOutcome, check } }),
        "Audit log",
      );
    }
  } else {
    // Only one request may process a refund at a time. A request left in "processing" by a
    // crash can be picked up again after REFUND_STALE_MS, but never while a Payfast refund's
    // result is unknown (payfast_check).
    const staleBefore = new Date(Date.now() - REFUND_STALE_MS).toISOString();
    claimed = await admin()
      .from("refund_requests")
      .update({ status: "processing", processing_started_at: now })
      .eq("id", requestId)
      .is("payfast_check", null)
      .or(
        `status.eq.requested,and(status.eq.processing,or(processing_started_at.is.null,processing_started_at.lt."${staleBefore}"))`,
      )
      .select("*");
  }
  if (claimed.error) throw internal(claimed.error);
  const row = claimed.data?.[0];
  if (!row) throw new Error("This refund is already being processed. Refresh in a few minutes.");

  // Each Payfast refund is saved the moment it succeeds, so a retry after a
  // failure part-way through only sends the refunds that are still missing.
  const { sent, legacyComplete } = readSentRefunds(row.payfast_refund_ids);
  const toSend = legacyComplete ? [] : remainingRefunds(allocateRefund(parts, data.amount_cents as number), sent);
  for (const part of toSend) {
    // Written before the call: if this request dies mid-call, the check stops anyone sending it again unseen.
    const intent: PayfastCheck = { ...part, startedAt: new Date().toISOString() };
    await must(admin().from("refund_requests").update({ payfast_check: intent }).eq("id", requestId), "Could not start the Payfast refund");
    let refundId: string;
    try {
      refundId = await refundPayfastPayment(part.pfPaymentId, part.amountCents);
    } catch (error) {
      if (error instanceof PayfastRefundRejected) {
        // Payfast turned it down, so no money moved: the request can simply be tried again.
        await logIfFailed(
          admin().from("refund_requests").update({ status: "requested", processing_started_at: null, payfast_check: null }).eq("id", requestId),
          `Resetting refund request ${requestId}`,
        );
        throw error;
      }
      await logIfFailed(
        admin().from("refund_requests").update({ payfast_check: { ...intent, problem: messageOf(error) } }).eq("id", requestId),
        `Recording the Payfast problem on refund request ${requestId}`,
      );
      throw new Error(
        `Payfast didn't confirm the refund of R${zar(part.amountCents)} on payment ${part.pfPaymentId} (${messageOf(error)}). It may have been paid. Check Payfast, then say on this request whether it went through.`,
      );
    }
    sent.push({ ...part, refundId });
    const saved = await admin().from("refund_requests").update({ payfast_refund_ids: sent, payfast_check: null }).eq("id", requestId);
    if (saved.error) {
      // The check is still set, so this payment isn't refunded again. Note the refund id on it if possible.
      await logIfFailed(
        admin().from("refund_requests").update({ payfast_check: { ...intent, refundId, problem: `Refunded in Payfast but not saved: ${saved.error.message}` } }).eq("id", requestId),
        `Recording Payfast refund ${refundId} on refund request ${requestId}`,
      );
      throw new Error(
        `Payfast refund ${refundId} (R${zar(part.amountCents)} on payment ${part.pfPaymentId}) went through but was not saved: ${saved.error.message}. Confirm it as refunded on refund request ${requestId}.`,
      );
    }
  }
  await revokeEnrolment(enrolment, "refunded");
  await must(admin().from("refund_requests").update({ status: "processed", resolved_at: new Date().toISOString() }).eq("id", requestId));
  // The refund has gone through. A failed email must not stop the credit note or show the admin an error.
  await sendMail({
    to: payer.email,
    ...refundProcessedEmail({ amountCents: data.amount_cents as number, forSomeoneElse: enrolment.user_id !== payer.id }),
  }).catch((error) => console.error("Refund processed email failed", error));
  await attachCredit(requestId, payer, enrolment, data.amount_cents as number);
}

async function attachCredit(requestId: string, payer: AppUser, enrolment: Enrolment, amountCents: number): Promise<void> {
  try {
    if (!enrolment.order_id) return;
    const order = await reloadOrder(enrolment.order_id);
    if (!order.xero_invoice_id) return;
    const course = await courseById(enrolment.course_id);
    let contactName = payer.name;
    let contactEmail = payer.email;
    let taxNumber: string | undefined;
    if (order.organisation_id) {
      const { data: org } = await admin().from("organisations").select("*").eq("id", order.organisation_id).single();
      if (org?.billing_email_ciphertext) {
        contactEmail = decryptString(org.billing_email_ciphertext as string);
        contactName = org.name as string;
      }
      taxNumber = orgVatNumber(org);
    }
    const contactId = await upsertXeroContact(contactName, contactEmail, taxNumber);
    const creditId = await createCreditNote({
      contactId,
      invoiceId: order.xero_invoice_id,
      description: `Partial refund — ${course.title}`,
      amount: amountCents / 100,
      reference: `refund-${requestId}`,
    });
    await must(admin().from("refund_requests").update({ xero_credit_note_id: creditId, credit_status: "complete" }).eq("id", requestId));
  } catch {
    await logIfFailed(admin().from("refund_requests").update({ credit_status: "failed" }).eq("id", requestId), "Recording a credit note failure");
  }
}

export async function clientPortal(user: AppUser) {
  if (!user.organisationId || !user.roles.includes("client")) throw new Error("Organisation portal only");
  const orgId = user.organisationId;
  const [{ data: org }, { data: members }, { data: courses }, { data: pools }, { data: orders }] = await Promise.all([
    admin().from("organisations").select("*").eq("id", orgId).single(),
    admin().from("organisation_members").select("user_id").eq("organisation_id", orgId),
    admin().from("courses").select("*").eq("published", true),
    admin().from("seat_pools").select("*").eq("organisation_id", orgId),
    admin().from("orders").select("*").eq("organisation_id", orgId).order("created_at", { ascending: false }),
  ]);
  const poolIds = (pools ?? []).map((pool) => pool.id as string);
  const [orgAdmins, { data: seats }] = await Promise.all([
    loadUsers((members ?? []).map((member) => member.user_id as string)),
    poolIds.length ? admin().from("seat_assignments").select("*").in("seat_pool_id", poolIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  const admins = orgAdmins.map((person) => ({ id: person.id, name: person.name, username: person.username }));
  const courseMap = await coursesById(
    [...(pools ?? []).map((pool) => pool.course_id as string), ...(seats ?? []).map((seat) => seat.course_id as string)],
    (courses ?? []) as Course[],
  );
  const poolViews = (pools ?? []).map((pool) => ({
    id: pool.id as string,
    courseId: pool.course_id as string,
    courseTitle: (courseMap.get(pool.course_id as string) as Course).title,
    seatsPurchased: pool.seats_purchased as number,
    seatsLeft: pool.seats_left as number,
    holdUntil: pool.hold_until as string,
    accessMonths: pool.access_months as number,
  }));
  const now = Date.now();
  const onHold = poolViews.filter((pool) => new Date(pool.holdUntil).getTime() > now);
  const assigned = (seats ?? []).filter((seat) => seat.status === "invited" || seat.status === "accepted");
  const seatSummary = {
    purchased: poolViews.reduce((sum, pool) => sum + pool.seatsPurchased, 0),
    active: assigned.length,
    accepted: assigned.filter((seat) => seat.status === "accepted").length,
    waiting: assigned.filter((seat) => seat.status === "invited").length,
    unused: onHold.reduce((sum, pool) => sum + pool.seatsLeft, 0),
    lapsed: poolViews.filter((pool) => new Date(pool.holdUntil).getTime() <= now).reduce((sum, pool) => sum + pool.seatsLeft, 0),
  };
  // Where a new invite goes: per course, the purchase on hold that lapses first.
  const inviteTargets = [...new Set(onHold.map((pool) => pool.courseId))]
    .map((courseId) => {
      const open = onHold.filter((pool) => pool.courseId === courseId && pool.seatsLeft > 0).sort((a, b) => a.holdUntil.localeCompare(b.holdUntil));
      return open.length
        ? {
            poolId: open[0].id,
            courseTitle: open[0].courseTitle,
            seatsLeft: open.reduce((sum, pool) => sum + pool.seatsLeft, 0),
            holdUntil: open[0].holdUntil,
            accessMonths: open[0].accessMonths,
          }
        : null;
    })
    .filter((target): target is NonNullable<typeof target> => Boolean(target));
  const learnerIds = [...new Set((seats ?? []).filter((seat) => seat.user_id && seat.status === "accepted").map((seat) => seat.user_id as string))];
  const { data: learnerEnrolments } = learnerIds.length
    ? await admin().from("enrolments").select("*").in("user_id", learnerIds)
    : { data: [] };
  const enrolmentOf = new Map(((learnerEnrolments ?? []) as Enrolment[]).map((row) => [`${row.user_id}:${row.course_id}`, row]));
  const takenUp = (seats ?? [])
    .map((seat) => (seat.user_id && seat.status === "accepted" ? enrolmentOf.get(`${seat.user_id}:${seat.course_id}`) : undefined))
    .filter((row): row is Enrolment => Boolean(row));
  const live = await liveLmsStatus(takenUp, courseMap, PORTAL_TALENT_WAIT_MS);
  const people = await Promise.all(
    (seats ?? []).map(async (seat) => {
      let progress: number | null = null;
      let accessEndsAt: string | null = null;
      let lmsAccess: string | null = null;
      let enrolmentId: string | null = null;
      let lms: LmsStatus = "inactive";
      let canExtendSeat = false;
      const row = seat.user_id && seat.status === "accepted" ? enrolmentOf.get(`${seat.user_id}:${seat.course_id}`) : undefined;
      if (row) {
        const status = live.get(row.id);
        progress = status?.progress ?? row.progress_percent;
        lms = status?.lms ?? "unknown";
        canExtendSeat = canExtend(snapshot(row, false));
        accessEndsAt = row.access_ends_at;
        lmsAccess = row.revoke_reason ?? row.lms_access;
        enrolmentId = row.id;
      }
      const course = courseMap.get(seat.course_id as string) as Course;
      return {
        id: seat.id as string,
        name: decryptString(seat.name_ciphertext as string),
        email: decryptString(seat.email_ciphertext as string),
        status: seat.status as string,
        courseTitle: course.title,
        courseSlug: course.slug,
        progress,
        accessEndsAt,
        lmsAccess,
        enrolmentId,
        lms,
        canExtend: canExtendSeat,
        invitedAt: seat.invited_at as string,
        extensionPriceCents: course.extension_price_cents,
        additionalMonths: course.additional_months,
      };
    }),
  );
  people.sort((a, b) => b.invitedAt.localeCompare(a.invitedAt));
  const config = await settings();
  // Per course: the seats nobody has taken up yet (unassigned, or invited and not accepted). One extension covers them all.
  const waitingIn = new Map<string, number>();
  for (const seat of seats ?? []) if (seat.status === "invited") waitingIn.set(seat.seat_pool_id as string, (waitingIn.get(seat.seat_pool_id as string) ?? 0) + 1);
  const holds = [...new Set(poolViews.map((pool) => pool.courseId))]
    .map((courseId) => {
      const held = poolViews.filter((pool) => pool.courseId === courseId && pool.seatsLeft + (waitingIn.get(pool.id) ?? 0) > 0);
      if (held.length === 0) return null;
      const dates = held.map((pool) => pool.holdUntil).sort();
      return {
        courseId,
        courseTitle: held[0].courseTitle,
        unused: held.reduce((sum, pool) => sum + pool.seatsLeft, 0),
        waiting: held.reduce((sum, pool) => sum + (waitingIn.get(pool.id) ?? 0), 0),
        firstHoldUntil: dates[0],
        lastHoldUntil: dates[dates.length - 1],
        lapsed: dates[dates.length - 1] <= new Date(now).toISOString(),
      };
    })
    .filter((hold): hold is NonNullable<typeof hold> => Boolean(hold))
    .sort((a, b) => a.firstHoldUntil.localeCompare(b.firstHoldUntil));
  return {
    name: user.name,
    roles: user.roles,
    organisation: {
      name: org?.name as string,
      billingEmail: org?.billing_email_ciphertext ? decryptString(org.billing_email_ciphertext as string) : "",
    },
    admins,
    courses: ((courses ?? []) as Course[]).map((course) => ({
      slug: course.slug,
      title: course.title,
      seatPriceCents: course.seat_price_cents,
      extensionPriceCents: course.extension_price_cents,
    })),
    pools: poolViews,
    holds,
    holdExtension: { feeCents: config.hold_extension_fee_cents, months: config.hold_extension_months },
    seatSummary,
    inviteTargets,
    people,
    orders: (orders ?? []).map((order) => ({
      id: order.id as string,
      type: order.type as string,
      amountCents: order.amount_cents as number,
      status: order.status as string,
      provisionStatus: order.provision_status as string,
      invoiceStatus: order.invoice_status as string,
      payerId: order.payer_user_id as string,
    })),
  };
}

/**
 * The organisation's learners who hold an active seat (access still open), with progress,
 * time left including extensions, and when the progress was last read from TalentLMS.
 */
export async function clientReport(user: AppUser): Promise<ProgressReport> {
  assertOrgPermission(user, "view_reports");
  if (!user.organisationId) throw new Error("Organisation portal only");
  const orgId = user.organisationId;
  const [{ data: org }, { data: pools }] = await Promise.all([
    admin().from("organisations").select("name").eq("id", orgId).single(),
    admin().from("seat_pools").select("id").eq("organisation_id", orgId),
  ]);
  const poolIds = (pools ?? []).map((pool) => pool.id as string);
  const { data: seats } = poolIds.length
    ? await admin().from("seat_assignments").select("*").in("seat_pool_id", poolIds).eq("status", "accepted")
    : { data: [] as Record<string, unknown>[] };
  const learnerIds = [...new Set((seats ?? []).map((seat) => seat.user_id as string | null).filter((id): id is string => Boolean(id)))];
  const { data: enrolments } = learnerIds.length
    ? await admin().from("enrolments").select("*").in("user_id", learnerIds).eq("organisation_id", orgId).eq("lms_access", "open")
    : { data: [] };
  const open = (enrolments ?? []) as Enrolment[];
  const seatOf = new Map((seats ?? []).map((seat) => [`${seat.user_id}:${seat.course_id}`, seat]));
  const active = open.filter((row) => seatOf.has(`${row.user_id}:${row.course_id}`));

  const [courses, { data: extensions }] = await Promise.all([
    coursesById(active.map((row) => row.course_id)),
    active.length
      ? admin().from("enrolment_extensions").select("enrolment_id, months").in("enrolment_id", active.map((row) => row.id))
      : Promise.resolve({ data: [] as { enrolment_id: string; months: number }[] }),
  ]);
  const live = await liveLmsStatus(active, courses, PORTAL_TALENT_WAIT_MS);
  const now = new Date();
  const rows: ReportRow[] = active.map((row) => {
    const seat = seatOf.get(`${row.user_id}:${row.course_id}`) as Record<string, unknown>;
    const status = live.get(row.id);
    const progress = status?.progress ?? row.progress_percent;
    const ext = (extensions ?? []).filter((item) => item.enrolment_id === row.id);
    const startedAt = new Date(row.access_starts_at);
    const endsAt = new Date(row.access_ends_at);
    const completed = Boolean(row.completed_at);
    return {
      enrolmentId: row.id,
      name: decryptString(seat.name_ciphertext as string),
      email: decryptString(seat.email_ciphertext as string),
      courseTitle: (courses.get(row.course_id) as Course).title,
      startedAt: row.access_starts_at,
      accessEndsAt: row.access_ends_at,
      progress,
      completed,
      daysLeft: daysLeft(endsAt, now),
      extensions: ext.length,
      extensionMonths: ext.reduce((sum, item) => sum + (item.months as number), 0),
      pace: pace({ startedAt, accessEndsAt: endsAt, progress, completed, now }),
      syncedAt: status?.live ? now.toISOString() : row.progress_synced_at,
    };
  });
  const sorted = sortRows(rows);
  return {
    organisation: (org?.name as string) ?? "",
    generatedAt: now.toISOString(),
    dataAsOf: oldestSync(sorted),
    missingSync: sorted.some((row) => !row.syncedAt),
    rows: sorted,
    summary: summarise(sorted),
  };
}

export async function inviteLearner(user: AppUser, input: { poolId: string; name: string; email: string }, origin: string) {
  assertOrgPermission(user, "invite_learners");
  if (!user.organisationId) throw new Error("Organisation portal only");
  const { data: pool } = await admin().from("seat_pools").select("*").eq("id", input.poolId).eq("organisation_id", user.organisationId).maybeSingle();
  if (!pool) throw new Error("Seat pool not found");
  if ((pool.seats_left as number) < 1) throw new Error("No seats left in this purchase");
  if (new Date(pool.hold_until as string).getTime() <= Date.now()) throw new Error("This seat purchase has lapsed");
  const email = normaliseEmail(input.email);
  const existingUser = await loadByEmail(email);
  if (existingUser) {
    const enrolment = await enrolmentFor(existingUser.id, pool.course_id as string);
    if (enrolment) {
      await sendMail({
        to: user.email,
        ...noticeEmail({
          subject: "That learner is already enrolled",
          heading: "Already enrolled",
          message: enrolledMessage(enrolment.lms_access === "revoked" || new Date(enrolment.access_ends_at).getTime() <= Date.now()),
          origin,
        }),
      }).catch((mailError) => console.error("Already-enrolled email failed", mailError));
      throw new Error(enrolledMessage(enrolment.lms_access === "revoked"));
    }
  }
  const { data: openInvite } = await admin()
    .from("seat_assignments")
    .select("id")
    .eq("email_hash", emailHash(email))
    .eq("course_id", pool.course_id)
    .eq("status", "invited")
    .maybeSingle();
  if (openInvite) {
    await sendMail({
      to: user.email,
      ...noticeEmail({
        subject: "That learner already has an invite",
        heading: "Already invited",
        message: "This person already has an open invite for the course. You can resend it from the People list.",
        origin,
      }),
    }).catch((mailError) => console.error("Already-invited email failed", mailError));
    throw new Error("This person already has an invite for the course.");
  }
  // Take the seat in one statement, so two invites sent at once cannot both get the last seat.
  if (!(await reserveSeat(pool.id as string))) throw new Error("No seats left in this purchase");
  const token = randomToken();
  const { error } = await admin().from("seat_assignments").insert({
    seat_pool_id: pool.id,
    course_id: pool.course_id,
    email_ciphertext: encryptString(email),
    email_hash: emailHash(email),
    name_ciphertext: encryptString(input.name.trim()),
    token_hash: hashToken(token),
    status: "invited",
  });
  if (error) {
    await releaseSeats(pool.id as string, 1);
    if (error.code === "23505") throw new Error("This person already has an invite for the course.");
    throw internal(error);
  }
  await sendSeatInvite({
    email,
    learnerName: input.name.trim(),
    pool: pool as SeatPoolRow,
    token,
    hasAccount: Boolean(existingUser),
    origin,
  });
}

type SeatPoolRow = { id: string; organisation_id: string; course_id: string; hold_until: string; access_months: number };

async function sendSeatInvite(input: {
  email: string;
  learnerName: string;
  pool: SeatPoolRow;
  token: string;
  hasAccount: boolean;
  origin: string;
}): Promise<void> {
  const course = await courseById(input.pool.course_id);
  const { data: org } = await admin().from("organisations").select("name").eq("id", input.pool.organisation_id).maybeSingle();
  await sendMail({
    to: input.email,
    ...seatInviteEmail({
      learnerName: input.learnerName,
      courseTitle: course.title,
      organisation: (org?.name as string | undefined) ?? "Your organisation",
      link: `${input.origin}/accept?token=${input.token}`,
      hasAccount: input.hasAccount,
      acceptBy: input.pool.hold_until,
      accessMonths: input.pool.access_months,
      origin: input.origin,
    }),
  });
}

async function reserveSeat(poolId: string): Promise<boolean> {
  const { data, error } = await admin().rpc("reserve_seat", { p_pool: poolId });
  if (error) throw internal(error);
  return data === true;
}

async function releaseSeats(poolId: string, count: number): Promise<void> {
  if (count < 1) return;
  const { error } = await admin().rpc("release_seats", { p_pool: poolId, p_count: count });
  if (error) throw internal(error);
}

async function loadByEmail(email: string): Promise<AppUser | null> {
  const { data } = await admin().from("profiles").select("id").eq("email_hash", emailHash(email)).maybeSingle();
  return data ? loadUser(data.id as string) : null;
}

export async function cancelInvite(user: AppUser, assignmentId: string): Promise<void> {
  assertOrgPermission(user, "invite_learners");
  if (!user.organisationId) throw new Error("Organisation portal only");
  const seat = await seatInOrg(assignmentId, user.organisationId);
  const notOpen = "Only an invite that has not been accepted can be cancelled";
  if (seat.status !== "invited") throw new Error(notOpen);
  // Only the request that actually cancels the invite gives the seat back.
  const { data: cancelled } = await admin()
    .from("seat_assignments")
    .update({ status: "cancelled", token_hash: null })
    .eq("id", assignmentId)
    .eq("status", "invited")
    .select("id");
  if (!cancelled?.length) throw new Error(notOpen);
  await releaseSeats(seat.seat_pool_id, 1);
}

export async function acceptSeat(input: {
  token: string;
  user: AppUser | null;
  username?: string;
  password?: string;
  origin: string;
}): Promise<{ email: string; lmsReady: boolean }> {
  const { data: seat } = await admin().from("seat_assignments").select("*").eq("token_hash", hashToken(input.token)).eq("status", "invited").maybeSingle();
  if (!seat) throw new Error("This invite is no longer valid");
  const { data: pool } = await admin().from("seat_pools").select("*").eq("id", seat.seat_pool_id).single();
  if (!pool || new Date(pool.hold_until as string).getTime() <= Date.now()) {
    const { data: lapsed } = await admin()
      .from("seat_assignments")
      .update({ status: "lapsed", token_hash: null })
      .eq("id", seat.id)
      .eq("status", "invited")
      .select("id");
    // Back in the pool, so the seat is usable if an admin extends the hold.
    if (pool && lapsed?.length) await releaseSeats(pool.id as string, lapsed.length);
    throw new Error("This seat expired before it was accepted");
  }
  const email = decryptString(seat.email_ciphertext as string);
  const name = decryptString(seat.name_ciphertext as string);
  let person = input.user;
  if (person && normaliseEmail(person.email) !== email) throw new Error("Log in with the invited email address");
  if (!person) {
    const existing = await loadByEmail(email);
    if (existing) throw new Error("Log in with your existing account to accept this seat");
    if (!input.username || !input.password) throw new Error("Choose a username and password");
    const created = await admin().auth.admin.createUser({
      email,
      password: input.password,
      email_confirm: true,
    });
    if (created.error || !created.data.user) throw new Error(created.error?.message ?? "Could not create the account");
    await createProfile(created.data.user.id, { username: input.username.trim().toLowerCase(), name, email, emailConfirmed: true }, ["student"]);
    person = await loadUser(created.data.user.id);
  }
  if (!person) throw new Error("Account not found");
  if (!person.roles.includes("student")) {
    await must(admin().from("user_roles").insert({ user_id: person.id, role: "student" }), "Could not accept the seat");
  }
  const already = await enrolmentFor(person.id, seat.course_id as string);
  if (already) throw new Error(enrolledMessage(already.lms_access === "revoked"));
  const now = new Date();
  const { data: enrolment, error } = await admin()
    .from("enrolments")
    .insert({
      user_id: person.id,
      course_id: seat.course_id,
      organisation_id: pool.organisation_id,
      order_id: pool.order_id,
      source: "org_seat",
      access_starts_at: now.toISOString(),
      access_ends_at: addMonths(now, pool.access_months as number).toISOString(),
    })
    .select("*")
    .single();
  if (error || !enrolment) throw internal(error, "Could not accept the seat");
  await must(
    admin()
      .from("seat_assignments")
      .update({ status: "accepted", user_id: person.id, accepted_at: now.toISOString(), token_hash: null })
      .eq("id", seat.id),
    "Could not accept the seat",
  );
  // The seat order's own status is about creating the pool, not this learner. If
  // TalentLMS fails here, the enrolment stays open without a TalentLMS user and
  // processQueues retries it (retryPendingLms).
  let lmsReady = true;
  try {
    await ensureLms(enrolment as Enrolment, email, name);
  } catch {
    lmsReady = false;
  }
  return { email, lmsReady };
}

export async function inviteOrgAdmin(
  actor: AppUser,
  input: { name: string; email: string; permissions?: OrgPermission[] },
  origin: string,
) {
  assertOrgPermission(actor, "org_settings");
  if (!actor.organisationId) throw new Error("Organisation portal only");
  const permissions = input.permissions ? cleanPermissions(input.permissions) : DEFAULT_NEW_ADMIN_PERMISSIONS;
  const email = normaliseEmail(input.email);
  const existing = await loadByEmail(email);
  if (existing?.organisationId && existing.organisationId !== actor.organisationId) {
    throw new Error("That person already administers another organisation");
  }
  if (existing) {
    if (!existing.roles.includes("client")) {
      await must(admin().from("user_roles").insert({ user_id: existing.id, role: "client" }), "Could not add the admin");
    }
    if (!existing.organisationId) {
      await must(admin().from("organisation_members").insert({ user_id: existing.id, organisation_id: actor.organisationId, permissions }), "Could not add the admin");
    }
    await sendMail({
      to: existing.email,
      ...clientAdminAddedEmail({ organisation: (await organisationName(actor.organisationId)) ?? "your organisation", origin }),
    });
    return;
  }
  const created = await admin().auth.admin.createUser({ email, password: randomPassword(), email_confirm: false });
  if (created.error || !created.data.user) throw new Error(created.error?.message ?? "Could not invite");
  const username = email.split("@")[0].replace(/[^a-z0-9._-]/g, "") + created.data.user.id.slice(0, 4);
  await createProfile(created.data.user.id, { username, name: input.name.trim(), email }, ["client"]);
  await must(
    admin().from("organisation_members").insert({ user_id: created.data.user.id, organisation_id: actor.organisationId, permissions }),
    "Could not add the admin",
  );
  const { sendSetPassword } = await import("./accounts");
  await sendSetPassword(email, input.name.trim(), origin, "client-admin-invite", {
    username,
    organisation: await organisationName(actor.organisationId),
  });
}

async function organisationName(id: string): Promise<string | undefined> {
  const { data } = await admin().from("organisations").select("name").eq("id", id).maybeSingle();
  return (data?.name as string | undefined) ?? undefined;
}

export async function removeOrgAdmin(actor: AppUser, userId: string): Promise<void> {
  assertOrgPermission(actor, "org_settings");
  if (!actor.organisationId) throw new Error("Organisation portal only");
  if (userId === actor.id) throw new Error("You cannot remove yourself");
  const members = await orgMembers(actor.organisationId);
  if (members.length < 2) throw new Error("An organisation needs at least one admin");
  const problem = coverageProblem(members, { userId, permissions: null });
  if (problem) throw new Error(problem);
  const { data: member } = await admin().from("organisation_members").select("user_id").eq("user_id", userId).eq("organisation_id", actor.organisationId).maybeSingle();
  if (!member) throw new Error("That person is not an admin here");
  await must(admin().from("organisation_members").delete().eq("user_id", userId), "Could not remove the admin");
  await must(admin().from("user_roles").delete().eq("user_id", userId).eq("role", "client"), "Could not remove the admin");
}

/** The organisation's admins and what each may do. */
export async function orgMembers(orgId: string): Promise<{ userId: string; permissions: OrgPermission[] }[]> {
  const { data } = await admin().from("organisation_members").select("user_id, permissions").eq("organisation_id", orgId);
  return (data ?? []).map((row) => ({ userId: row.user_id as string, permissions: cleanPermissions((row.permissions as string[]) ?? []) }));
}

/** Turns an organisation admin's permissions on or off. Needs Organisation settings, and someone must keep it. */
export async function setOrgAdminPermissions(actor: AppUser, userId: string, permissions: OrgPermission[]): Promise<void> {
  assertOrgPermission(actor, "org_settings");
  const orgId = actor.organisationId as string;
  const members = await orgMembers(orgId);
  if (!members.some((member) => member.userId === userId)) throw new Error("That person is not an admin here");
  const next = cleanPermissions(permissions);
  const problem = coverageProblem(members, { userId, permissions: next });
  if (problem) throw new Error(problem);
  const { error } = await admin().from("organisation_members").update({ permissions: next }).eq("user_id", userId).eq("organisation_id", orgId);
  if (error) throw internal(error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: actor.id, action: "org_permissions", detail: { userId, permissions: next } }), "Audit log");
}

/** Before leaving, gives another admin every permission that only the actor holds. */
export async function handOverPermissions(actor: AppUser, userId: string): Promise<OrgPermission[]> {
  assertOrgPermission(actor, "org_settings");
  if (userId === actor.id) throw new Error("Choose another admin.");
  const orgId = actor.organisationId as string;
  const members = await orgMembers(orgId);
  const target = members.find((member) => member.userId === userId);
  if (!target) throw new Error("That person is not an admin here");
  const given = permissionsOnlyHeldBy(members, actor.id);
  const next = cleanPermissions([...target.permissions, ...given]);
  const { error } = await admin().from("organisation_members").update({ permissions: next }).eq("user_id", userId).eq("organisation_id", orgId);
  if (error) throw internal(error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: actor.id, action: "org_permissions_handover", detail: { userId, given } }), "Audit log");
  return given;
}

export async function saveBillingEmail(user: AppUser, email: string): Promise<void> {
  assertOrgPermission(user, "org_settings");
  if (!user.organisationId) throw new Error("Organisation portal only");
  const normal = normaliseEmail(email);
  await must(
    admin()
      .from("organisations")
      .update({ billing_email_ciphertext: encryptString(normal), billing_email_hash: emailHash(normal) })
      .eq("id", user.organisationId),
    "Could not save the billing email",
  );
}

/** The admin portal's courses, plus the latest orders and people when the open tab shows them. */
export async function adminHome(parts: { orders?: boolean; people?: boolean } = {}) {
  const none = Promise.resolve({ data: [] as Record<string, unknown>[] });
  const [{ data: courses }, { data: orders }, { data: users }] = await Promise.all([
    admin().from("courses").select("*").order("title"),
    parts.orders ? admin().from("orders").select("*").order("created_at", { ascending: false }).limit(100) : none,
    parts.people ? admin().from("profiles").select("id").order("created_at", { ascending: false }).limit(100) : none,
  ]);
  // Seat hold extensions are listed on the Seats tab instead.
  const orderViews = parts.orders
    ? await describeOrders(((orders ?? []) as Order[]).filter((order) => order.type !== "hold_extension"), (courses ?? []) as Course[])
    : [];
  const people = parts.people
    ? (await loadUsers((users ?? []).map((row) => row.id as string))).map((person) => ({
        id: person.id,
        username: person.username,
        name: person.name,
        email: person.email,
        roles: person.roles,
      }))
    : [];
  return { courses: courses ?? [], orders: orderViews, people };
}

export type AdminOrderView = {
  id: string;
  /** What kind of order, in words, e.g. "Organisational seat purchase". */
  kind: string;
  courseTitle: string;
  /** Seats or months, e.g. "5 seats" or "3 months". */
  quantity: string;
  /** The organisation, for organisation orders. */
  organisation: string | null;
  /** The student it was for (individual orders), or the learners extended (organisation extensions). */
  people: { name: string; email: string }[];
  createdAt: string;
  amountCents: number;
  status: string;
  provisionStatus: string;
  /** Why access couldn't be set up, when it failed (e.g. a duplicate purchase). */
  provisionError: string | null;
  invoiceStatus: string;
  /** Why invoicing failed, when it did. */
  invoiceError: string | null;
  /** When the worker next tries a failed step, or that it has stopped and needs Retry. */
  retryNote: string | null;
  /** A failed step an admin can start again now. */
  canRetry: boolean;
  xeroInvoiceId: string | null;
  /** payfast, eft, cash or other. */
  method: string;
  reference: string | null;
  note: string | null;
  refundedCents: number;
  /** A student's own course or extension, so a refund can end their access. */
  canEndAccess: boolean;
  /** Admin-recorded refunds on this order, with their Xero state. */
  recordedRefunds: { id: string; amountCents: number; date: string; method: string; creditStatus: string; creditError: string | null }[];
};

const ORDER_KINDS: Record<string, string> = {
  individual_enrolment: "Individual enrolment",
  seat_purchase: "Organisational seat purchase",
  individual_extension: "Individual extension",
  org_extension: "Organisational extension",
  hold_extension: "Seat hold extension",
  manual_payment: "Payment",
};

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/** Turns orders into rows that say what each was for: the course, the organisation or student, and how many. */
async function describeOrders(orders: Order[], courses: Course[]): Promise<AdminOrderView[]> {
  const titles = new Map(courses.map((course) => [course.id, course.title]));
  const orgIds = [...new Set(orders.map((order) => order.organisation_id).filter((id): id is string => Boolean(id)))];
  const extensionEnrolments = [...new Set(orders.filter((order) => order.type === "org_extension").flatMap((order) => order.metadata?.enrolmentIds ?? []))];
  const orderIds = orders.map((order) => order.id);
  const [{ data: orgs }, { data: enrolments }, { data: recorded }, { data: orderEnrolments }] = await Promise.all([
    orgIds.length ? admin().from("organisations").select("id, name").in("id", orgIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    extensionEnrolments.length
      ? admin().from("enrolments").select("id, user_id").in("id", extensionEnrolments)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    orderIds.length ? admin().from("order_refunds").select("*").in("order_id", orderIds).order("refunded_at") : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    orderIds.length ? admin().from("enrolments").select("id, order_id").in("order_id", orderIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  const orderOfEnrolment = new Map((orderEnrolments ?? []).map((row) => [row.id as string, row.order_id as string]));
  const { data: requested } = orderEnrolments?.length
    ? await admin().from("refund_requests").select("enrolment_id, amount_cents").in("enrolment_id", [...orderOfEnrolment.keys()]).in("status", ["processed", "processing"])
    : { data: [] as Record<string, unknown>[] };
  const refundedOf = new Map<string, number>();
  const add = (orderId: string | undefined, cents: number) => orderId && refundedOf.set(orderId, (refundedOf.get(orderId) ?? 0) + cents);
  for (const row of requested ?? []) add(orderOfEnrolment.get(row.enrolment_id as string), row.amount_cents as number);
  for (const row of recorded ?? []) add(row.order_id as string, row.amount_cents as number);
  const orgNames = new Map((orgs ?? []).map((org) => [org.id as string, org.name as string]));
  const learnerOf = new Map((enrolments ?? []).map((row) => [row.id as string, row.user_id as string]));
  const users = await loadUsers([...new Set([...orders.map((order) => order.payer_user_id), ...learnerOf.values()])]);
  const usersById = new Map(users.map((user) => [user.id, user]));
  const person = (id: string | undefined) => {
    const found = id ? usersById.get(id) : undefined;
    return found ? { name: found.name, email: found.email } : { name: "Unknown person", email: "" };
  };
  return orders.map((order) => {
    const months = order.metadata?.months ?? order.quantity;
    const learners = (order.metadata?.enrolmentIds ?? []).map((id) => learnerOf.get(id)).filter(Boolean) as string[];
    const quantity =
      order.type === "seat_purchase"
        ? plural(order.quantity, "seat")
        : order.type === "org_extension"
          ? learners.length
            ? `${plural(months, "month")} × ${plural(learners.length, "learner")}`
            : plural(months, "month")
          : order.type === "individual_extension" || order.type === "hold_extension"
            ? plural(months, "month")
            : order.access_months
              ? `${plural(order.access_months, "month")} access`
              : "";
    const isOrg = Boolean(order.organisation_id) || order.type === "seat_purchase" || order.type === "org_extension" || order.type === "hold_extension";
    return {
      id: order.id,
      kind: order.type === "manual_payment" ? `Payment: ${order.metadata?.description ?? ""}` : (ORDER_KINDS[order.type] ?? order.type),
      courseTitle: titles.get(order.course_id) ?? "Course",
      quantity,
      organisation: isOrg ? (orgNames.get(order.organisation_id ?? "") ?? "Not recorded") : null,
      people: order.type === "org_extension" ? learners.map(person) : isOrg ? [] : [person(order.payer_user_id)],
      createdAt: order.paid_at ?? (order as Order & { created_at: string }).created_at,
      amountCents: order.amount_cents,
      status: order.status,
      provisionStatus: order.provision_status,
      provisionError: order.provision_status === "failed" ? (order.metadata?.provisionError ?? null) : null,
      invoiceStatus: order.invoice_status,
      invoiceError: order.invoice_status === "failed" ? (order.metadata?.invoiceError ?? null) : null,
      ...retryState(order),
      xeroInvoiceId: order.xero_invoice_id,
      method: order.payment_method ?? "payfast",
      reference: order.payment_reference ?? null,
      note: order.note ?? null,
      refundedCents: refundedOf.get(order.id) ?? 0,
      canEndAccess: !order.organisation_id && (order.type === "individual_enrolment" || order.type === "individual_extension"),
      recordedRefunds: (recorded ?? [])
        .filter((row) => row.order_id === order.id)
        .map((row) => ({
          id: row.id as string,
          amountCents: row.amount_cents as number,
          date: row.refunded_at as string,
          method: row.method as string,
          creditStatus: row.credit_status as string,
          creditError: (row.credit_error as string | null) ?? null,
        })),
    };
  });
}

export type AdminRefund = {
  id: string;
  status: string;
  amountCents: number;
  createdAt: string;
  resolvedAt: string | null;
  learner: string;
  email: string;
  courseTitle: string;
  /** The calculation the student saw; empty for requests made before refunds were worked out by use. */
  quote: Partial<RefundQuote>;
  /** A Payfast refund whose result isn't known: an admin must check Payfast before processing goes on. */
  payfastCheck: PayfastCheck | null;
};

/** Refund requests on the admin Billing tab: newest first, with who asked, for which course, and how the amount was worked out. */
export async function adminRefunds(): Promise<AdminRefund[]> {
  const { data: rows } = await admin().from("refund_requests").select("*").order("created_at", { ascending: false }).limit(100);
  const requests = rows ?? [];
  if (requests.length === 0) return [];
  const { data: enrolments } = await admin()
    .from("enrolments")
    .select("id, user_id, course_id")
    .in("id", requests.map((row) => row.enrolment_id as string));
  const enrolmentOf = new Map((enrolments ?? []).map((row) => [row.id as string, row]));
  const [people, courses] = await Promise.all([
    loadUsers(requests.map((row) => row.payer_user_id as string)),
    coursesById((enrolments ?? []).map((row) => row.course_id as string)),
  ]);
  const personOf = new Map(people.map((person) => [person.id, person]));
  return requests.map((row) => {
    const person = personOf.get(row.payer_user_id as string);
    const enrolment = enrolmentOf.get(row.enrolment_id as string);
    return {
      id: row.id as string,
      status: row.status as string,
      amountCents: row.amount_cents as number,
      createdAt: row.created_at as string,
      resolvedAt: (row.resolved_at as string | null) ?? null,
      learner: person?.name ?? "Unknown person",
      email: person?.email ?? "",
      courseTitle: enrolment ? (courses.get(enrolment.course_id as string)?.title ?? "Unknown course") : "Unknown course",
      quote: (row.quote ?? {}) as Partial<RefundQuote>,
      payfastCheck: (row.payfast_check ?? null) as PayfastCheck | null,
    };
  });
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

/** The admin Users tab's Edit view: who the person is and every course they are or were on. */
export async function adminUserDetail(userId: string) {
  const person = await loadUser(userId);
  if (!person) return null;
  const [courses, orgName] = await Promise.all([
    userCourses(person.id),
    person.organisationId ? organisationName(person.organisationId) : Promise.resolve(undefined),
  ]);
  return {
    user: {
      id: person.id,
      name: person.name,
      username: person.username,
      email: person.email,
      emailConfirmed: person.emailConfirmed,
      roles: person.roles,
      organisationName: orgName ?? "",
    },
    courses,
  };
}

export type AdminSeat = {
  id: string;
  name: string;
  email: string;
  seatStatus: string;
  courseTitle: string;
  organisationName: string;
  invitedAt: string;
  enrolmentId: string | null;
  accessEndsAt: string | null;
  revokeReason: string | null;
  /** From TalentLMS when it answered, otherwise the last synced value. Null before the seat is taken up. */
  progress: number | null;
  /** Whether TalentLMS has the learner active and enrolled on the course; "unknown" when it could not be asked. */
  lms: LmsStatus;
  canExtend: boolean;
  /** The course's default extra months, used by the free extension button. */
  additionalMonths: number;
};

const SEAT_LIMIT = 200;
const TALENT_LOOKUP_MS = 6000;

/** Every seat ever assigned, newest first, with live TalentLMS status for the people who took one up. */
export async function adminSeats(): Promise<AdminSeat[]> {
  const { data: seats } = await admin()
    .from("seat_assignments")
    .select("*")
    .order("invited_at", { ascending: false })
    .limit(SEAT_LIMIT);
  const rows = seats ?? [];
  if (rows.length === 0) return [];
  const poolIds = [...new Set(rows.map((seat) => seat.seat_pool_id as string))];
  const userIds = [...new Set(rows.map((seat) => seat.user_id as string | null).filter((id): id is string => Boolean(id)))];
  const [{ data: pools }, { data: enrolments }, courses] = await Promise.all([
    admin().from("seat_pools").select("id, organisation_id").in("id", poolIds),
    userIds.length ? admin().from("enrolments").select("*").in("user_id", userIds) : Promise.resolve({ data: [] }),
    coursesById(rows.map((seat) => seat.course_id as string)),
  ]);
  const orgIds = [...new Set((pools ?? []).map((pool) => pool.organisation_id as string))];
  const { data: orgs } = orgIds.length ? await admin().from("organisations").select("id, name").in("id", orgIds) : { data: [] };
  const orgOfPool = new Map((pools ?? []).map((pool) => [pool.id as string, pool.organisation_id as string]));
  const orgName = new Map((orgs ?? []).map((org) => [org.id as string, org.name as string]));
  const enrolmentOf = new Map(((enrolments ?? []) as Enrolment[]).map((row) => [`${row.user_id}:${row.course_id}`, row]));

  const live = await liveLmsStatus(
    rows.map((seat) => (seat.user_id ? enrolmentOf.get(`${seat.user_id}:${seat.course_id}`) : undefined)).filter((row): row is Enrolment => Boolean(row)),
    courses,
    TALENT_LOOKUP_MS,
  );

  return rows.map((seat) => {
    const course = courses.get(seat.course_id as string) as Course;
    const enrolment = seat.user_id ? enrolmentOf.get(`${seat.user_id}:${seat.course_id}`) : undefined;
    const status = enrolment ? live.get(enrolment.id) : undefined;
    const lms: LmsStatus = status?.lms ?? "inactive";
    const progress: number | null = status ? status.progress : null;
    return {
      id: seat.id as string,
      name: decryptString(seat.name_ciphertext as string),
      email: decryptString(seat.email_ciphertext as string),
      seatStatus: seat.status as string,
      courseTitle: course.title,
      organisationName: orgName.get(orgOfPool.get(seat.seat_pool_id as string) ?? "") ?? "",
      invitedAt: seat.invited_at as string,
      enrolmentId: enrolment?.id ?? null,
      accessEndsAt: enrolment?.access_ends_at ?? null,
      revokeReason: enrolment?.revoke_reason ?? null,
      progress,
      lms,
      canExtend: enrolment ? canExtend(snapshot(enrolment, false)) : false,
      additionalMonths: course.additional_months,
    };
  });
}

export type LmsStatus = "active" | "inactive" | "unknown";

/**
 * Live TalentLMS state for each enrolment: one call per TalentLMS user, a few at a time, and
 * never holding the page past `waitMs`. Active means the user is active in TalentLMS and still
 * enrolled on the course. Progress falls back to the last synced figure when TalentLMS is quiet.
 */
async function liveLmsStatus(
  enrolments: Enrolment[],
  courses: Map<string, Course>,
  waitMs: number,
): Promise<Map<string, { lms: LmsStatus; progress: number; live: boolean }>> {
  const talentIds = [...new Set(enrolments.map((row) => row.talentlms_user_id).filter((id): id is string => Boolean(id)))];
  const states = new Map<string, TalentSeatState | null>();
  if (talentConfigured() && talentIds.length) {
    await withTimeout(
      eachLimited(talentIds, 6, async (id) => {
        states.set(id, await talentUserState(id).catch(() => null));
      }),
      waitMs,
    );
  }
  const result = new Map<string, { lms: LmsStatus; progress: number; live: boolean }>();
  for (const row of enrolments) {
    const course = courses.get(row.course_id);
    let lms: LmsStatus = "inactive";
    let progress = row.progress_percent;
    let live = false;
    if (row.talentlms_user_id && course?.talentlms_course_id) {
      const state = states.get(row.talentlms_user_id);
      if (!state) lms = "unknown";
      else {
        const percent = state.courses.get(course.talentlms_course_id);
        lms = state.userActive && percent !== undefined ? "active" : "inactive";
        if (percent !== undefined) {
          progress = percent;
          live = true;
        }
      }
    }
    result.set(row.id, { lms, progress, live });
  }
  return result;
}

async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  return Promise.race([promise, new Promise<void>((resolve) => setTimeout(resolve, ms))]);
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

export async function grantFreeMonths(actorId: string, enrolmentId: string, months: number): Promise<void> {
  await applyExtension(enrolmentId, months, "admin", null, actorId);
}

/**
 * The organisation's seat purchases for one course that still hold seats nobody has taken up:
 * never assigned (seats_left) or invited but not yet accepted. Accepted seats aren't held.
 */
async function heldPools(organisationId: string, courseId: string) {
  const { data: pools } = await admin()
    .from("seat_pools")
    .select("id, hold_until, seats_left")
    .eq("organisation_id", organisationId)
    .eq("course_id", courseId);
  const ids = (pools ?? []).map((pool) => pool.id as string);
  const { data: invited } = ids.length
    ? await admin().from("seat_assignments").select("seat_pool_id").in("seat_pool_id", ids).eq("status", "invited")
    : { data: [] as { seat_pool_id: string }[] };
  const waitingIn = new Map<string, number>();
  for (const row of invited ?? []) waitingIn.set(row.seat_pool_id as string, (waitingIn.get(row.seat_pool_id as string) ?? 0) + 1);
  return (pools ?? [])
    .map((pool) => ({ id: pool.id as string, holdUntil: pool.hold_until as string, unused: pool.seats_left as number, waiting: waitingIn.get(pool.id as string) ?? 0 }))
    .filter((pool) => pool.unused + pool.waiting > 0);
}

/** Moves each pool's hold on by `months`, idempotently per order: targets are recorded once, in the audit log, before any pool changes. */
async function extendPools(poolIds: string[], months: number, actorId: string, orderId: string): Promise<Record<string, string>> {
  const { data: recorded } = await admin()
    .from("audit_log")
    .select("detail")
    .eq("action", "seat_hold_extended")
    .eq("detail->>orderId", orderId)
    .limit(1)
    .maybeSingle();
  let holds = (recorded?.detail as { holds?: Record<string, string> } | undefined)?.holds;
  const { data: pools } = await admin().from("seat_pools").select("id, hold_until").in("id", poolIds);
  if (!holds) {
    const now = new Date();
    holds = Object.fromEntries((pools ?? []).map((pool) => [pool.id as string, nextHoldUntil(new Date(pool.hold_until as string), months, now).toISOString()]));
    const { error } = await admin().from("audit_log").insert({ actor_id: actorId, action: "seat_hold_extended", detail: { orderId, months, holds } });
    if (error) throw internal(error);
  }
  for (const pool of pools ?? []) {
    const target = holds[pool.id as string];
    if (target && new Date(pool.hold_until as string).getTime() < new Date(target).getTime()) {
      const { error } = await admin().from("seat_pools").update({ hold_until: target }).eq("id", pool.id);
      if (error) throw internal(error);
    }
  }
  return holds;
}

/**
 * An organisation extends the hold on one course's seats nobody has taken up yet. One flat
 * admin fee covers all of them. With a fee this starts a Payfast checkout (the holds move once
 * the payment is confirmed); with no fee it extends straight away.
 */
export async function holdExtensionCheckout(
  user: AppUser,
  courseId: string,
  origin: string,
): Promise<{ free: true } | { free: false; url: string; fields: PayfastFields; orderId: string }> {
  assertOrgPermission(user, "buy_seats");
  if (!user.organisationId) throw new Error("Only an organisation admin can extend a seat hold");
  if (!user.emailConfirmed) throw new Error("Confirm your email before paying. Use the link we sent you.");
  const pools = await heldPools(user.organisationId, courseId);
  if (pools.length === 0) throw new Error("No seats on this course are waiting to be taken up, so there's nothing to hold.");
  const config = await settings();
  const course = await courseById(courseId);
  const fee = config.hold_extension_fee_cents;
  const months = config.hold_extension_months;
  const free = fee === 0;
  const { data: order, error } = await admin()
    .from("orders")
    .insert({
      payer_user_id: user.id,
      organisation_id: user.organisationId,
      course_id: courseId,
      type: "hold_extension",
      quantity: 1,
      unit_amount_cents: fee,
      amount_cents: fee,
      refund_percent: course.refund_percent,
      access_months: null,
      // A free extension needs no payment or invoice.
      ...(free ? { status: "paid", invoice_status: "complete" } : {}),
      metadata: {
        poolIds: pools.map((pool) => pool.id),
        months,
        unused: pools.reduce((sum, pool) => sum + pool.unused, 0),
        waiting: pools.reduce((sum, pool) => sum + pool.waiting, 0),
      },
    })
    .select("*")
    .single();
  if (error || !order) throw internal(error, "Could not start the extension");
  if (free) {
    await applyHoldExtension(order as Order);
    await must(admin().from("orders").update({ provision_status: "complete" }).eq("id", order.id));
    return { free: true };
  }
  const fields = checkoutFields(order as Order, course, user, origin, "/client?tab=seats&paid=1");
  return { free: false, url: payfastProcessUrl(), fields, orderId: order.id };
}

async function applyHoldExtension(order: Order): Promise<void> {
  const poolIds = order.metadata.poolIds ?? [];
  if (poolIds.length === 0) throw new Error("Hold extension has no seat purchases");
  await extendPools(poolIds, order.metadata.months ?? 1, order.payer_user_id, order.id);
}

export type AdminHoldRequest = {
  id: string;
  createdAt: string;
  organisation: string;
  courseTitle: string;
  unused: number;
  waiting: number;
  months: number;
  feeCents: number;
  status: string;
  provisionStatus: string;
  newHoldUntil: string | null;
};

export type AdminHoldPool = {
  id: string;
  organisation: string;
  courseTitle: string;
  seatsPurchased: number;
  unused: number;
  waiting: number;
  holdUntil: string;
};

/** The admin Seats tab: organisations' hold extension requests, and the seat purchases still holding seats. */
export async function adminHolds(): Promise<{ requests: AdminHoldRequest[]; pools: AdminHoldPool[] }> {
  const [{ data: orders }, { data: pools }] = await Promise.all([
    admin().from("orders").select("*").eq("type", "hold_extension").order("created_at", { ascending: false }).limit(100),
    admin().from("seat_pools").select("*").order("hold_until").limit(300),
  ]);
  const poolIds = (pools ?? []).map((pool) => pool.id as string);
  const orderIds = (orders ?? []).map((order) => order.id as string);
  const [{ data: invited }, { data: audits }, { data: orgs }, { data: courses }] = await Promise.all([
    poolIds.length ? admin().from("seat_assignments").select("seat_pool_id").in("seat_pool_id", poolIds).eq("status", "invited") : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    orderIds.length
      ? admin().from("audit_log").select("detail").eq("action", "seat_hold_extended").in("detail->>orderId", orderIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    admin().from("organisations").select("id, name"),
    admin().from("courses").select("id, title"),
  ]);
  const orgName = new Map((orgs ?? []).map((org) => [org.id as string, org.name as string]));
  const courseTitle = new Map((courses ?? []).map((course) => [course.id as string, course.title as string]));
  const waitingIn = new Map<string, number>();
  for (const row of invited ?? []) waitingIn.set(row.seat_pool_id as string, (waitingIn.get(row.seat_pool_id as string) ?? 0) + 1);
  const newHold = new Map<string, string>();
  for (const row of audits ?? []) {
    const detail = row.detail as { orderId?: string; holds?: Record<string, string> };
    const dates = Object.values(detail.holds ?? {}).sort();
    if (detail.orderId && dates.length) newHold.set(detail.orderId, dates[0]);
  }
  return {
    requests: ((orders ?? []) as (Order & { created_at: string })[]).map((order) => ({
      id: order.id,
      createdAt: order.created_at,
      organisation: orgName.get(order.organisation_id ?? "") ?? "Organisation",
      courseTitle: courseTitle.get(order.course_id) ?? "Course",
      unused: order.metadata.unused ?? 0,
      waiting: order.metadata.waiting ?? 0,
      months: order.metadata.months ?? 1,
      feeCents: order.amount_cents,
      status: order.status,
      provisionStatus: order.provision_status,
      newHoldUntil: newHold.get(order.id) ?? null,
    })),
    pools: (pools ?? [])
      .map((pool) => ({
        id: pool.id as string,
        organisation: orgName.get(pool.organisation_id as string) ?? "Organisation",
        courseTitle: courseTitle.get(pool.course_id as string) ?? "Course",
        seatsPurchased: pool.seats_purchased as number,
        unused: pool.seats_left as number,
        waiting: waitingIn.get(pool.id as string) ?? 0,
        holdUntil: pool.hold_until as string,
      }))
      .filter((pool) => pool.unused + pool.waiting > 0),
  };
}

/** What the Terms say about seat holds, from the current settings. */
export async function seatHoldTerms(): Promise<{ holdMonths: number; feeCents: number; extensionMonths: number }> {
  const config = await settings();
  return { holdMonths: config.seat_hold_months, feeCents: config.hold_extension_fee_cents, extensionMonths: config.hold_extension_months };
}

export async function extendHold(poolId: string, months: number): Promise<void> {
  const { data: pool } = await admin().from("seat_pools").select("hold_until").eq("id", poolId).single();
  if (!pool) throw new Error("Seat purchase not found");
  const next = nextHoldUntil(new Date(pool.hold_until as string), months, new Date());
  await must(admin().from("seat_pools").update({ hold_until: next.toISOString() }).eq("id", poolId), "Could not extend the hold");
}

export async function resendSeatInvite(user: AppUser, assignmentId: string, origin: string): Promise<void> {
  if (!user.organisationId && !user.roles.includes("admin")) throw new Error("Not allowed");
  const seat = user.organisationId ? await seatInOrg(assignmentId, user.organisationId) : await seatAny(assignmentId);
  if (seat.status !== "invited") throw new Error("That invite is not open");
  const token = randomToken();
  await must(admin().from("seat_assignments").update({ token_hash: hashToken(token) }).eq("id", seat.id), "Could not resend the invite");
  const email = decryptString(seat.email_ciphertext);
  const { data: pool } = await admin().from("seat_pools").select("*").eq("id", seat.seat_pool_id).single();
  if (!pool) throw new Error("Seat purchase not found");
  await sendSeatInvite({
    email,
    learnerName: decryptString(seat.name_ciphertext),
    pool: pool as SeatPoolRow,
    token,
    hasAccount: Boolean(await loadByEmail(email)),
    origin,
  });
}

async function seatInOrg(assignmentId: string, organisationId: string) {
  const seat = await seatAny(assignmentId);
  const { data: pool } = await admin().from("seat_pools").select("organisation_id").eq("id", seat.seat_pool_id).single();
  if (pool?.organisation_id !== organisationId) throw new Error("Seat not found");
  return seat;
}

async function seatAny(assignmentId: string) {
  const { data: seat } = await admin().from("seat_assignments").select("*").eq("id", assignmentId).maybeSingle();
  if (!seat) throw new Error("Seat not found");
  return seat as {
    id: string;
    seat_pool_id: string;
    status: string;
    email_ciphertext: string;
    name_ciphertext: string;
    course_id: string;
  };
}

async function lapseInvites(): Promise<void> {
  const { data: pools } = await admin().from("seat_pools").select("id").lt("hold_until", new Date().toISOString());
  for (const pool of pools ?? []) {
    // Count the invites this update actually lapsed, not ones read beforehand.
    const { data: lapsed } = await admin()
      .from("seat_assignments")
      .update({ status: "lapsed", token_hash: null })
      .eq("seat_pool_id", pool.id)
      .eq("status", "invited")
      .select("id");
    await releaseSeats(pool.id as string, lapsed?.length ?? 0);
  }
}

async function revokeDue(): Promise<void> {
  const { data } = await admin().from("enrolments").select("*").eq("lms_access", "open");
  for (const row of (data ?? []) as Enrolment[]) {
    const decision = decideAccess(snapshot(row, await extensionOpen(row)), new Date());
    if (decision === "revoke_time" || decision === "revoke_completed") {
      try {
        await revokeEnrolment(row, decision === "revoke_time" ? "time_ended" : "completed");
      } catch {
        // Leave the row open so the next cron, or the open-course click, tries again.
      }
    }
  }
}

async function retryCredits(): Promise<void> {
  const { data } = await admin().from("refund_requests").select("*").eq("status", "processed").eq("credit_status", "failed");
  for (const row of data ?? []) {
    const payer = await loadUser(row.payer_user_id as string);
    const { data: enrolment } = await admin().from("enrolments").select("*").eq("id", row.enrolment_id).maybeSingle();
    if (payer && enrolment) await attachCredit(row.id as string, payer, enrolment as Enrolment, row.amount_cents as number);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

export function assertRole(user: AppUser, role: Role): void {
  if (!user.roles.includes(role)) throw new Error("You do not have access to this portal");
}

// ---- Billing history (organisation and student portals) ----

export type BillingRow = {
  id: string;
  kind: "order" | "refund";
  date: string;
  /** e.g. "Organisational seat purchase · 5 seats". */
  title: string;
  courseTitle: string;
  /** Negative for money paid back. */
  amountCents: number;
  /** Payment status for orders, refund status for refunds. */
  status: string;
  /** What the order is for has been set up (seats, access, hold), or the refund's Xero credit note is recorded. */
  fulfilment: "done" | "in_progress" | "failed" | "not_applicable";
  /** Order ID with a Xero invoice behind it, for the View invoice button. */
  invoiceOrderId: string | null;
  invoiceStatus: "ready" | "preparing" | "none";
};

const BILLING_KINDS: Record<string, string> = {
  individual_enrolment: "Course enrolment",
  seat_purchase: "Organisational seat purchase",
  individual_extension: "Access extension",
  org_extension: "Access extension for learners",
  hold_extension: "Seat hold extension",
};

/** Abandoned checkouts aren't billing; only show one still waiting on Payfast for this long. */
const PENDING_SHOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Everything billed to an organisation or to a student who paid for themselves, newest first:
 * payments with their status, invoice and what they set up, and refunds paid back.
 */
export async function billingHistory(scope: { organisationId: string } | { userId: string }): Promise<BillingRow[]> {
  const ordersQuery = admin().from("orders").select("*").order("created_at", { ascending: false }).limit(300);
  const { data: orderRows } =
    "organisationId" in scope
      ? await ordersQuery.eq("organisation_id", scope.organisationId)
      : await ordersQuery.eq("payer_user_id", scope.userId).is("organisation_id", null);
  const orders = ((orderRows ?? []) as (Order & { created_at: string })[]).filter(
    (order) => order.status !== "pending" || Date.now() - new Date(order.created_at).getTime() < PENDING_SHOWN_MS,
  );
  const orderIds = orders.map((order) => order.id);
  // Refunds belong to the order that paid for the enrolment.
  const { data: enrolments } = orderIds.length
    ? await admin().from("enrolments").select("id, order_id, course_id").in("order_id", orderIds)
    : { data: [] as Record<string, unknown>[] };
  const enrolmentIds = (enrolments ?? []).map((row) => row.id as string);
  const [{ data: refunds }, { data: recorded }] = await Promise.all([
    enrolmentIds.length
      ? admin().from("refund_requests").select("*").in("enrolment_id", enrolmentIds).order("created_at", { ascending: false })
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    orderIds.length ? admin().from("order_refunds").select("*").in("order_id", orderIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  const courseOfOrder = new Map(orders.map((order) => [order.id, order.course_id]));
  const courses = await coursesById([...orders.map((order) => order.course_id), ...(enrolments ?? []).map((row) => row.course_id as string)]);
  const courseOfEnrolment = new Map((enrolments ?? []).map((row) => [row.id as string, row.course_id as string]));
  const title = (id: string | undefined) => (id ? (courses.get(id)?.title ?? "Course") : "Course");

  const orderRowsOut: BillingRow[] = orders.map((order) => {
    const months = order.metadata?.months ?? order.quantity;
    const count =
      order.type === "seat_purchase"
        ? plural(order.quantity, "seat")
        : order.type === "org_extension"
          ? `${plural(months, "month")} × ${plural(order.metadata?.enrolmentIds?.length ?? 1, "learner")}`
          : order.type === "hold_extension"
            ? `${plural((order.metadata?.unused ?? 0) + (order.metadata?.waiting ?? 0), "seat")} · ${plural(months, "month")}`
            : order.type === "manual_payment"
              ? ""
            : order.type === "individual_extension"
              ? plural(months, "month")
              : order.access_months
                ? `${plural(order.access_months, "month")} access`
                : "";
    const paid = order.status === "paid";
    const manual = (order.payment_method ?? "payfast") !== "payfast";
    const label = order.type === "manual_payment" ? (order.metadata?.description ?? "Payment") : (BILLING_KINDS[order.type] ?? humaniseType(order.type));
    return {
      id: order.id,
      kind: "order",
      date: order.paid_at ?? order.created_at,
      title: `${label}${count ? ` · ${count}` : ""}${manual ? ` · paid by ${order.payment_method === "eft" ? "EFT" : order.payment_method}` : ""}`,
      courseTitle: title(order.course_id),
      amountCents: order.amount_cents,
      status: order.status,
      fulfilment: !paid ? "not_applicable" : order.provision_status === "complete" ? "done" : order.provision_status === "failed" ? "failed" : "in_progress",
      invoiceOrderId: order.xero_invoice_id ? order.id : null,
      invoiceStatus: order.xero_invoice_id ? "ready" : paid && order.amount_cents > 0 ? "preparing" : "none",
    };
  });
  const refundRowsOut: BillingRow[] = (refunds ?? []).map((refund) => ({
    id: refund.id as string,
    kind: "refund",
    date: (refund.resolved_at as string | null) ?? (refund.created_at as string),
    title: "Refund",
    courseTitle: title(courseOfEnrolment.get(refund.enrolment_id as string)),
    amountCents: -(refund.amount_cents as number),
    status: refund.status as string,
    fulfilment:
      refund.status !== "processed"
        ? "not_applicable"
        : refund.credit_status === "complete"
          ? "done"
          : refund.credit_status === "failed"
            ? "failed"
            : "in_progress",
    invoiceOrderId: null,
    invoiceStatus: "none",
  }));
  const recordedRowsOut: BillingRow[] = (recorded ?? []).map((refund) => ({
    id: refund.id as string,
    kind: "refund",
    date: refund.refunded_at as string,
    title: refund.method === "bank_transfer" ? "Refund · paid to your bank account" : "Refund",
    courseTitle: title(courseOfOrder.get(refund.order_id as string)),
    amountCents: -(refund.amount_cents as number),
    status: "processed",
    fulfilment: refund.credit_status === "complete" ? "done" : refund.credit_status === "failed" ? "failed" : "in_progress",
    invoiceOrderId: null,
    invoiceStatus: "none",
  }));
  return [...orderRowsOut, ...refundRowsOut, ...recordedRowsOut].sort((a, b) => b.date.localeCompare(a.date));
}

function humaniseType(value: string): string {
  const text = value.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Whether this person may open the invoice for this order: its payer, an admin of its organisation, or a site admin. */
export async function invoiceForViewer(user: AppUser, orderId: string): Promise<string> {
  const order = await reloadOrder(orderId);
  const allowed =
    user.roles.includes("admin") ||
    (order.organisation_id ? user.organisationId === order.organisation_id && user.roles.includes("client") : order.payer_user_id === user.id);
  if (!allowed) throw new Error("Order not found");
  if (!order.xero_invoice_id) throw new Error("The invoice for this payment isn't ready yet.");
  return order.xero_invoice_id;
}

// ---- Manual reconciliation (admin Billing tab) ----

export type ManualPaymentInput = {
  payer: { organisationId: string } | { userId: string };
  kind: "seat_purchase" | "individual_enrolment" | "individual_extension" | "hold_extension" | "manual_payment";
  courseId: string;
  /** Seats for a seat purchase, months for an extension. */
  quantity?: number;
  /** For a payment-only record: what it was for. */
  description?: string;
  amountCents: number;
  method: "eft" | "cash" | "other";
  paidAt: string;
  reference?: string;
  note?: string;
};

/**
 * Records a payment received outside Payfast (EFT, cash) as a paid order. The background worker
 * then sets up what it's for, exactly as for a Payfast payment, and invoices it in Xero with the
 * payment against the bank account, dated and referenced as received, for bank reconciliation.
 */
export async function recordManualPayment(actor: AppUser, input: ManualPaymentInput): Promise<string> {
  assertRole(actor, "admin");
  if (!Number.isInteger(input.amountCents) || input.amountCents < 0 || input.amountCents > 100_000_000) throw new Error("Enter the amount received.");
  const paidAt = new Date(input.paidAt);
  if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 86_400_000) throw new Error("Enter the date the money arrived.");
  const course = await courseById(input.courseId);
  const isOrg = "organisationId" in input.payer;
  const metadata: Order["metadata"] = {};
  let quantity = 1;
  let accessMonths: number | null = null;
  let payerId: string;
  let organisationId: string | null = null;

  if (isOrg) {
    organisationId = (input.payer as { organisationId: string }).organisationId;
    const { data: org } = await admin().from("organisations").select("id").eq("id", organisationId).maybeSingle();
    if (!org) throw new Error("Organisation not found");
    // The order needs a person; invoices still go to the organisation's billing email.
    const { data: members } = await admin().from("organisation_members").select("user_id").eq("organisation_id", organisationId);
    const people = await loadUsers((members ?? []).map((row) => row.user_id as string));
    const contact = people.find((person) => person.roles.includes("client") && !person.deleted);
    if (!contact) throw new Error("This organisation has no admin to put the payment under. Add an organisation admin first.");
    payerId = contact.id;
  } else {
    const person = await loadUser((input.payer as { userId: string }).userId);
    if (!person || person.deleted) throw new Error("Student not found");
    payerId = person.id;
  }

  switch (input.kind) {
    case "seat_purchase":
      if (!isOrg) throw new Error("Seats are bought by an organisation.");
      quantity = input.quantity ?? 0;
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) throw new Error("Enter how many seats were paid for.");
      accessMonths = course.access_months;
      break;
    case "individual_enrolment":
      if (isOrg) throw new Error("An enrolment is for a student. Use seats for an organisation.");
      await assertCanEnrol(payerId, null, course.id);
      accessMonths = course.access_months;
      break;
    case "individual_extension": {
      if (isOrg) throw new Error("Choose the student whose access to extend.");
      const months = input.quantity ?? 0;
      if (!Number.isInteger(months) || months < 1 || months > 36) throw new Error("Enter the months paid for.");
      const enrolment = await enrolmentFor(payerId, course.id);
      if (!enrolment || enrolment.source !== "individual") throw new Error("This student has no course of their own on this course to extend.");
      if (!canExtend(snapshot(enrolment, false))) throw new Error("This enrolment cannot be extended.");
      quantity = months;
      metadata.enrolmentIds = [enrolment.id];
      metadata.months = months;
      break;
    }
    case "hold_extension": {
      if (!isOrg) throw new Error("Seat holds belong to an organisation.");
      const pools = await heldPools(organisationId as string, course.id);
      if (pools.length === 0) throw new Error("This organisation has no untaken seats on this course to hold.");
      const months = input.quantity ?? (await settings()).hold_extension_months;
      if (!Number.isInteger(months) || months < 1 || months > 24) throw new Error("Enter the months to extend the hold by.");
      Object.assign(metadata, {
        poolIds: pools.map((pool) => pool.id),
        months,
        unused: pools.reduce((sum, pool) => sum + pool.unused, 0),
        waiting: pools.reduce((sum, pool) => sum + pool.waiting, 0),
      });
      break;
    }
    case "manual_payment": {
      const description = input.description?.trim() ?? "";
      if (description.length < 3 || description.length > 200) throw new Error("Describe what the payment was for, as it should read on the invoice.");
      metadata.description = description;
      break;
    }
  }

  const { data: order, error } = await admin()
    .from("orders")
    .insert({
      payer_user_id: payerId,
      organisation_id: organisationId,
      course_id: course.id,
      type: input.kind,
      quantity,
      unit_amount_cents: Math.round(input.amountCents / quantity),
      amount_cents: input.amountCents,
      refund_percent: course.refund_percent,
      access_months: accessMonths,
      status: "paid",
      // Nothing to invoice for a zero amount.
      ...(input.amountCents === 0 ? { invoice_status: "complete" } : {}),
      metadata,
      payment_method: input.method,
      paid_at: paidAt.toISOString(),
      payment_reference: input.reference?.trim() || null,
      note: input.note?.trim() || null,
      recorded_by: actor.id,
    })
    .select("id")
    .single();
  if (error || !order) throw internal(error, "Could not record the payment");
  await logIfFailed(
    admin().from("audit_log").insert({ actor_id: actor.id, action: "manual_payment_recorded", detail: { orderId: order.id, kind: input.kind, amountCents: input.amountCents, method: input.method } }),
    "Audit log",
  );
  return order.id as string;
}

/** What's already been paid back on an order: processed refund requests on its enrolments plus refunds recorded by an admin. */
async function refundedOnOrder(orderId: string): Promise<number> {
  const [{ data: enrolments }, { data: manual }] = await Promise.all([
    admin().from("enrolments").select("id").eq("order_id", orderId),
    admin().from("order_refunds").select("amount_cents").eq("order_id", orderId),
  ]);
  const ids = (enrolments ?? []).map((row) => row.id as string);
  const { data: requests } = ids.length
    ? await admin().from("refund_requests").select("amount_cents").in("enrolment_id", ids).in("status", ["processed", "processing"])
    : { data: [] as { amount_cents: number }[] };
  const sum = (rows: { amount_cents: unknown }[] | null) => (rows ?? []).reduce((total, row) => total + (row.amount_cents as number), 0);
  return sum(requests) + sum(manual);
}

export type ManualRefundInput = {
  orderId: string;
  amountCents: number;
  method: "bank_transfer" | "payfast" | "other";
  refundedAt: string;
  reference?: string;
  note?: string;
  /** End the student's access (enrolments and extensions bought for themselves only). */
  endAccess: boolean;
};

/**
 * Records a refund paid outside the site's own refund flow (from the bank, or in the Payfast
 * dashboard). It shows in every billing view, and Xero gets a credit note with a refund payment
 * out of the matching account.
 */
export async function recordManualRefund(actor: AppUser, input: ManualRefundInput): Promise<void> {
  assertRole(actor, "admin");
  const order = await reloadOrder(input.orderId);
  if (order.status !== "paid") throw new Error("Only a paid order can be refunded.");
  if (!Number.isInteger(input.amountCents) || input.amountCents < 1) throw new Error("Enter the amount refunded.");
  const left = order.amount_cents - (await refundedOnOrder(order.id));
  if (input.amountCents > left) throw new Error(`Only R${(left / 100).toFixed(2)} of this payment hasn't been refunded yet.`);
  const refundedAt = new Date(input.refundedAt);
  if (Number.isNaN(refundedAt.getTime()) || refundedAt.getTime() > Date.now() + 86_400_000) throw new Error("Enter the date the refund was paid.");
  const individual = !order.organisation_id && (order.type === "individual_enrolment" || order.type === "individual_extension");
  if (input.endAccess && !individual) throw new Error("Ending access applies to a student's own course. For organisation seats, cancel or remove seats separately.");
  const { data: row, error } = await admin()
    .from("order_refunds")
    .insert({
      order_id: order.id,
      amount_cents: input.amountCents,
      method: input.method,
      refunded_at: refundedAt.toISOString(),
      reference: input.reference?.trim() || null,
      note: input.note?.trim() || null,
      ended_access: input.endAccess,
      recorded_by: actor.id,
      // No invoice in Xero means nothing to credit.
      credit_status: order.xero_invoice_id || order.invoice_status !== "complete" ? "pending" : "complete",
    })
    .select("id")
    .single();
  if (error || !row) throw internal(error, "Could not record the refund");
  if (input.endAccess) {
    const enrolmentId = order.metadata.enrolmentIds?.[0];
    const { data: enrolment } = enrolmentId
      ? await admin().from("enrolments").select("*").eq("id", enrolmentId).maybeSingle()
      : await admin().from("enrolments").select("*").eq("order_id", order.id).maybeSingle();
    if (enrolment) await revokeEnrolment(enrolment as Enrolment, "refunded");
  }
  await logIfFailed(
    admin().from("audit_log").insert({ actor_id: actor.id, action: "manual_refund_recorded", detail: { orderId: order.id, refundId: row.id, amountCents: input.amountCents, method: input.method, endAccess: input.endAccess } }),
    "Audit log",
  );
  const payer = await loadUser(order.payer_user_id);
  if (payer && !order.organisation_id) {
    await sendMail({ to: payer.email, ...refundProcessedEmail({ amountCents: input.amountCents, forSomeoneElse: false }) }).catch((mailError) =>
      console.error("Manual refund email failed", mailError),
    );
  }
}

/** Credit notes (with refund payments) in Xero for refunds an admin recorded. Retried every run until done. */
async function recordOrderRefundCredits(): Promise<void> {
  const { data } = await admin().from("order_refunds").select("*").in("credit_status", ["pending", "failed"]).limit(50);
  for (const refund of data ?? []) {
    try {
      const order = await reloadOrder(refund.order_id as string);
      // Wait for the order's own invoice first.
      if (!order.xero_invoice_id) continue;
      const payer = await loadUser(order.payer_user_id);
      if (!payer) throw new Error("Payer not found");
      let contactName = payer.name;
      let contactEmail = payer.email;
      let taxNumber: string | undefined;
      if (order.organisation_id) {
        const { data: org } = await admin().from("organisations").select("*").eq("id", order.organisation_id).single();
        if (org?.billing_email_ciphertext) {
          contactEmail = decryptString(org.billing_email_ciphertext as string);
          contactName = org.name as string;
        }
        taxNumber = orgVatNumber(org);
      }
      const course = await courseById(order.course_id);
      const contactId = await upsertXeroContact(contactName, contactEmail, taxNumber);
      const creditId = await createCreditNote({
        contactId,
        invoiceId: order.xero_invoice_id,
        description: `Refund — ${course.title}`,
        amount: (refund.amount_cents as number) / 100,
        reference: `refund-${refund.id}`,
        refund: { via: refund.method === "payfast" ? "payfast" : "bank", date: refund.refunded_at as string, reference: (refund.reference as string | null) ?? undefined },
      });
      // Xero finds the credit note by its reference if this has to be retried.
      await must(admin().from("order_refunds").update({ xero_credit_note_id: creditId, credit_status: "complete", credit_error: null }).eq("id", refund.id));
    } catch (error) {
      await logIfFailed(admin().from("order_refunds").update({ credit_status: "failed", credit_error: messageOf(error) }).eq("id", refund.id), "Recording a credit note failure");
    }
  }
}

/** Choices for the admin's Record a payment form. */
export async function manualPaymentOptions() {
  const [{ data: orgs }, { data: courses }, { data: students }] = await Promise.all([
    admin().from("organisations").select("id, name").order("name"),
    admin().from("courses").select("id, title, individual_price_cents, seat_price_cents, extension_price_cents").order("title"),
    admin().from("user_roles").select("user_id").eq("role", "student"),
  ]);
  const people = await loadUsers((students ?? []).map((row) => row.user_id as string));
  return {
    organisations: (orgs ?? []).map((org) => ({ id: org.id as string, name: org.name as string })),
    students: people
      .filter((person) => !person.deleted)
      .map((person) => ({ id: person.id, name: person.name, email: person.email }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    courses: (courses ?? []).map((course) => ({
      id: course.id as string,
      title: course.title as string,
      individualPriceCents: course.individual_price_cents as number,
      seatPriceCents: course.seat_price_cents as number,
      extensionPriceCents: course.extension_price_cents as number,
    })),
  };
}
