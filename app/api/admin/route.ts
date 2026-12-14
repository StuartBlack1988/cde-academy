import { after, NextResponse } from "next/server";
import { z } from "zod";
import { inviteUser } from "@/lib/accounts";
import {
  assertRole,
  createCourse,
  decideRefund,
  extendHold,
  grantFreeMonths,
  resendSeatInvite,
  saveCourse,
  saveSettings,
} from "@/lib/commerce";
import { completeTalentSync, startRun } from "@/lib/crud";
import { jsonError, viewer } from "@/lib/http";
import { TALENT_SYNC_JOB } from "@/lib/lms-sync";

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
  refundAdminFeeCents: z.number().int().nonnegative(),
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
  action: z.enum(["course", "course-create", "settings", "refund", "months", "hold", "invite", "resend", "crud-run"]),
  id: z.string().uuid().optional(),
  course: z.unknown().optional(),
  seatHoldMonths: z.number().int().positive().optional(),
  clearingCode: z.union([z.string(), z.number()]).optional(),
  salesTaxType: z.string().optional(),
  requestId: z.string().uuid().optional(),
  decision: z.enum(["process", "decline"]).optional(),
  enrolmentId: z.string().uuid().optional(),
  months: z.number().int().positive().max(24).optional(),
  poolId: z.string().uuid().optional(),
  name: z.string().optional(),
  email: z.string().optional(),
  roles: z.array(z.enum(["admin", "client", "student"])).max(3).optional(),
  organisationName: z.string().max(200).optional(),
  assignmentId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    assertRole(user, "admin");
    const body = bodySchema.parse(await request.json());
    const origin = new URL(request.url).origin;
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
    if (body.action === "refund" && body.requestId && body.decision) {
      await decideRefund(user, body.requestId, body.decision);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "months" && body.enrolmentId && body.months) {
      await grantFreeMonths(user.id, body.enrolmentId, body.months);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "hold" && body.poolId && body.months) {
      await extendHold(body.poolId, body.months);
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
    return jsonError(error);
  }
}
