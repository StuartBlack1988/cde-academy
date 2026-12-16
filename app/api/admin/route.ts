import { after, NextResponse } from "next/server";
import { z } from "zod";
import { inviteUser } from "@/lib/accounts";
import {
  assertRole,
  createCourse,
  decideRefund,
  extendHold,
  grantFreeMonths,
  processQueues,
  recordManualPayment,
  recordManualRefund,
  resendSeatInvite,
  retryOrder,
  saveCourse,
  saveSettings,
} from "@/lib/commerce";
import { completeTalentSync, startRun } from "@/lib/crud";
import { appOrigin, jsonError, viewer } from "@/lib/http";
import { TALENT_SYNC_JOB } from "@/lib/lms-sync";
import { forLog } from "@/lib/errors";
import { changeTestimonial } from "@/lib/feedback";
import { resetMfa } from "@/lib/profile";
import { admin, logIfFailed } from "@/lib/db";

// "Run now" finishes the TalentLMS sync after the response, within this limit.
export const maxDuration = 300;

const courseSchema = z.object({
  slug: z
    .string()
    .trim()
    .min(1, "Add a web address (slug)")
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "The slug may only use lowercase letters, numbers and single hyphens"),
  title: z.string().trim().min(1, "Add a title").max(200),
  summary: z.string().trim().max(1000),
  overview: z.string().trim().max(5000),
  accreditation: z.string().trim().max(2000),
  individualPriceCents: z.number().int().nonnegative(),
  seatPriceCents: z.number().int().nonnegative(),
  extensionPriceCents: z.number().int().nonnegative(),
  accessMonths: z.number().int().positive().max(120),
  additionalMonths: z.number().int().min(1).max(24),
  cpdPoints: z.number().int().nonnegative().max(1000),
  talentlmsCourseId: z.string().trim().max(100),
  published: z.boolean(),
});

/** Validates course fields and reports the first problem in words an admin can act on. */
function parseCourse(value: unknown) {
  const result = courseSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(issue ? `${issue.path.join(".") || "Course"}: ${issue.message}` : "Check the course details");
  }
  return result.data;
}

const bodySchema = z.object({
  action: z.enum(["course", "course-create", "settings", "refund", "months", "hold", "invite", "resend", "crud-run", "retry-order", "reset-mfa", "testimonial"]),
  /** For "testimonial": what the learner asked for. */
  testimonialChange: z.enum(["withdraw-consent", "remove"]).optional(),
  orderId: z.string().uuid().optional(),
  id: z.string().uuid().optional(),
  course: z.unknown().optional(),
  seatHoldMonths: z.number().int().positive().optional(),
  clearingCode: z.union([z.string(), z.number()]).optional(),
  salesTaxType: z.string().optional(),
  requestId: z.string().uuid().optional(),
  decision: z.enum(["process", "decline"]).optional(),
  /** What the admin found in Payfast for a refund whose result wasn't known. */
  payfastOutcome: z.enum(["sent", "not_sent"]).optional(),
  /** For a refund Payfast pays out to a bank account: the buyer's account, passed to Payfast and not stored. */
  bankAccount: z
    .object({
      holder: z.string().trim().min(1, "Enter the account holder's name.").max(255),
      bank: z.string().trim().min(1, "Choose the bank.").max(255),
      branchCode: z.string().trim().regex(/^\d{1,6}$/, "The branch code is up to 6 digits."),
      accountNumber: z.string().trim().regex(/^\d{1,12}$/, "The account number is up to 12 digits."),
      accountType: z.enum(["current", "savings"]),
    })
    .optional(),
  enrolmentId: z.string().uuid().optional(),
  poolId: z.string().uuid().optional(),
  name: z.string().optional(),
  email: z.string().optional(),
  roles: z.array(z.enum(["admin", "client", "student"])).max(3).optional(),
  organisationName: z.string().max(200).optional(),
  assignmentId: z.string().uuid().optional(),
});

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const text = (max: number) => z.string().trim().max(max).optional();

/** Billing → Record a payment: money received outside Payfast. */
const manualPaymentSchema = z.object({
  action: z.literal("manual-payment"),
  payerType: z.enum(["organisation", "student"]),
  payerId: z.string().uuid("Choose who paid."),
  kind: z.enum(["seat_purchase", "individual_enrolment", "individual_extension", "hold_extension", "manual_payment"]),
  courseId: z.string().uuid("Choose the course."),
  quantity: z.number().int().positive().optional(),
  description: text(200),
  amountCents: z.number().int().min(0, "Enter the amount received."),
  method: z.enum(["eft", "cash", "other"]),
  paidAt: isoDate,
  reference: text(100),
  note: text(500),
});

/** Billing → Record a refund: money paid back outside the refund request flow. */
const manualRefundSchema = z.object({
  action: z.literal("manual-refund"),
  orderId: z.string().uuid(),
  amountCents: z.number().int().positive("Enter the amount refunded."),
  method: z.enum(["bank_transfer", "payfast", "other"]),
  refundedAt: isoDate,
  reference: text(100),
  note: text(500),
  endAccess: z.boolean(),
});

export async function POST(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    assertRole(user, "admin");
    const raw = (await request.json()) as { action?: string };
    if (raw.action === "manual-payment") {
      const input = manualPaymentSchema.parse(raw);
      const orderId = await recordManualPayment(user, {
        payer: input.payerType === "organisation" ? { organisationId: input.payerId } : { userId: input.payerId },
        kind: input.kind,
        courseId: input.courseId,
        quantity: input.quantity,
        description: input.description,
        amountCents: input.amountCents,
        method: input.method,
        paidAt: `${input.paidAt}T12:00:00+02:00`,
        reference: input.reference,
        note: input.note,
      });
      // Set it up and invoice it now rather than at the next queue cron.
      after(() => processQueues().catch((error) => console.error("Queue run after manual payment failed", forLog(error))));
      return NextResponse.json({ ok: true, id: orderId, message: "Payment recorded. It's being set up and invoiced in Xero now." });
    }
    if (raw.action === "manual-refund") {
      const input = manualRefundSchema.parse(raw);
      await recordManualRefund(user, { ...input, refundedAt: `${input.refundedAt}T12:00:00+02:00` });
      after(() => processQueues().catch((error) => console.error("Queue run after manual refund failed", forLog(error))));
      return NextResponse.json({ ok: true, message: "Refund recorded. The credit note is being created in Xero now." });
    }
    const body = bodySchema.parse(raw);
    const origin = appOrigin(request);
    if (body.action === "course-create") {
      const id = await createCourse(parseCourse(body.course));
      return NextResponse.json({ ok: true, id, message: "Course added" });
    }
    if (body.action === "course" && body.id) {
      await saveCourse({ id: body.id, ...parseCourse(body.course) });
      return NextResponse.json({ ok: true, message: "Course saved" });
    }
    if (body.action === "settings" && body.seatHoldMonths && body.clearingCode !== undefined) {
      await saveSettings({
        seatHoldMonths: body.seatHoldMonths,
        clearingCode: String(body.clearingCode),
        salesTaxType: body.salesTaxType,
      });
      return NextResponse.json({ ok: true });
    }
    if (body.action === "reset-mfa" && body.id) {
      return NextResponse.json({ ok: true, message: await resetMfa(user, body.id) });
    }
    if (body.action === "testimonial" && body.id && body.testimonialChange) {
      return NextResponse.json({ ok: true, message: await changeTestimonial(user, body.id, body.testimonialChange) });
    }
    if (body.action === "retry-order" && body.orderId) {
      await retryOrder(user, body.orderId);
      after(() => processQueues().catch((error) => console.error("Queue run after order retry failed", forLog(error))));
      return NextResponse.json({ ok: true, message: "Retrying now. Refresh in a minute to see the result." });
    }
    if (body.action === "refund" && body.requestId && body.decision) {
      const decision = await decideRefund(user, body.requestId, body.decision, body.payfastOutcome, body.bankAccount);
      return NextResponse.json({ ok: true, ...decision });
    }
    // The months come from the course (seats) and the admin profile (holds), never from the browser.
    if (body.action === "months" && body.enrolmentId) {
      await grantFreeMonths(user.id, body.enrolmentId);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "hold" && body.poolId) {
      await extendHold(user.id, body.poolId);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "invite") {
      const email = z.string().trim().email("Enter a valid email address").safeParse(body.email ?? "");
      if (!email.success) throw new Error("Enter a valid email address.");
      const result = await inviteUser(
        { name: body.name ?? "", email: email.data, roles: body.roles ?? [], organisationName: body.organisationName },
        origin,
      );
      return NextResponse.json({ ok: true, message: result.message });
    }
    if (body.action === "resend" && body.assignmentId) {
      await resendSeatInvite(user, body.assignmentId, origin);
      await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "seat_invite_resent", detail: { assignmentId: body.assignmentId } }), "Audit log");
      return NextResponse.json({ ok: true });
    }
    if (body.action === "crud-run") {
      // Open today's row first so a clash ("already running") is reported here, then sync in the background.
      const run = await startRun(TALENT_SYNC_JOB, "manual");
      after(() => completeTalentSync(run, process.env.APP_URL || origin));
      return NextResponse.json({ ok: true, message: "TalentLMS Sync started. This page updates when you refresh it." });
    }
    throw new Error("That action is not available");
  } catch (error) {
    // Report the first form problem in plain words rather than zod's JSON.
    if (error instanceof z.ZodError) return jsonError(new Error(error.issues[0]?.message ?? "Check the form"));
    return jsonError(error);
  }
}
