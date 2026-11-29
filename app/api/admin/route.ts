import { NextResponse } from "next/server";
import { z } from "zod";
import { inviteAdmin } from "@/lib/accounts";
import {
  assertRole,
  decideRefund,
  extendHold,
  grantFreeMonths,
  resendSeatInvite,
  saveCourse,
  saveSettings,
} from "@/lib/commerce";
import { jsonError, viewer } from "@/lib/http";

const bodySchema = z.object({
  action: z.enum(["course", "settings", "refund", "months", "hold", "invite-admin", "resend"]),
  id: z.string().uuid().optional(),
  title: z.string().optional(),
  summary: z.string().optional(),
  overview: z.string().optional(),
  accreditation: z.string().optional(),
  individualPriceCents: z.number().int().nonnegative().optional(),
  seatPriceCents: z.number().int().nonnegative().optional(),
  extensionPriceCents: z.number().int().nonnegative().optional(),
  accessMonths: z.number().int().positive().optional(),
  refundPercent: z.number().int().min(0).max(100).optional(),
  talentlmsCourseId: z.string().optional(),
  published: z.boolean().optional(),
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
  assignmentId: z.string().uuid().optional(),
});

export async function POST(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    assertRole(user, "admin");
    const body = bodySchema.parse(await request.json());
    const origin = new URL(request.url).origin;
    if (body.action === "course" && body.id && body.title && body.individualPriceCents !== undefined && body.seatPriceCents !== undefined && body.extensionPriceCents !== undefined && body.accessMonths && body.refundPercent !== undefined && body.talentlmsCourseId !== undefined && body.published !== undefined) {
      await saveCourse({
        id: body.id,
        title: body.title,
        summary: body.summary ?? "",
        overview: body.overview ?? "",
        accreditation: body.accreditation ?? "",
        individualPriceCents: body.individualPriceCents,
        seatPriceCents: body.seatPriceCents,
        extensionPriceCents: body.extensionPriceCents,
        accessMonths: body.accessMonths,
        refundPercent: body.refundPercent,
        talentlmsCourseId: body.talentlmsCourseId,
        published: body.published,
      });
      return NextResponse.json({ ok: true });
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
    if (body.action === "invite-admin" && body.email && body.name) {
      await inviteAdmin(body.email, body.name, origin);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "resend" && body.assignmentId) {
      await resendSeatInvite(user, body.assignmentId, origin);
      return NextResponse.json({ ok: true });
    }
    throw new Error("That action is not available");
  } catch (error) {
    return jsonError(error);
  }
}
