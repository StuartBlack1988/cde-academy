import { NextResponse } from "next/server";
import { z } from "zod";
import {
  assertRole,
  cancelInvite,
  createCheckout,
  holdExtensionCheckout,
  inviteLearner,
  inviteOrgAdmin,
  removeOrgAdmin,
  resendSeatInvite,
  saveBillingEmail,
} from "@/lib/commerce";
import { assertOrgPermission } from "@/lib/accounts";
import { emailHash, normaliseEmail } from "@/lib/crypto";
import { admin, logIfFailed } from "@/lib/db";
import { appOrigin, jsonError, viewer } from "@/lib/http";

const bodySchema = z.object({
  action: z.enum(["invite", "cancel", "extend", "extend-hold", "reinstate-hold", "billing", "admin-invite", "admin-remove", "resend", "buy-seats"]),
  poolId: z.string().uuid().optional(),
  courseId: z.string().uuid().optional(),
  assignmentId: z.string().uuid().optional(),
  enrolmentId: z.string().uuid().optional(),
  enrolmentIds: z.array(z.string().uuid()).optional(),
  name: z.string().optional(),
  email: z.string().optional(),
  userId: z.string().uuid().optional(),
  courseSlug: z.string().optional(),
  quantity: z.number().int().positive().max(1000).optional(),
  months: z.number().int().positive().max(24).optional(),
  /** The organisation admin confirmed it may share the invitee's name and email (POPIA s 12). */
  confirmShare: z.boolean().optional(),
});

export async function POST(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    assertRole(user, "client");
    const body = bodySchema.parse(await request.json());
    const origin = appOrigin(request);
    if (body.action === "buy-seats") {
      if (!body.courseSlug || !body.quantity) throw new Error("Choose a course and a number of seats");
      return NextResponse.json(await createCheckout(user, { courseSlug: body.courseSlug, kind: "seats", quantity: body.quantity }, origin));
    }
    if (body.action === "extend-hold" || body.action === "reinstate-hold") {
      if (!body.courseId) throw new Error("Choose a course");
      const reinstate = body.action === "reinstate-hold";
      const result = await holdExtensionCheckout(user, body.courseId, origin, reinstate ? "reinstate" : "extend");
      return NextResponse.json(result.free ? { ok: true, message: reinstate ? "Hold reinstated." : "Hold extended." } : result);
    }
    if (body.action === "invite") {
      if (!body.poolId || !body.name || !body.email) throw new Error("Name, email, and a seat pool are required");
      if (!body.confirmShare) throw new Error("Tick the box to confirm your organisation may share this person's details.");
      await inviteLearner(user, { poolId: body.poolId, name: body.name, email: body.email }, origin);
      await logIfFailed(
        admin().from("audit_log").insert({
          actor_id: user.id,
          action: "learner_invited",
          detail: { poolId: body.poolId, email_hash: emailHash(normaliseEmail(body.email)), shareConfirmed: true },
        }),
        "Audit log",
      );
      return NextResponse.json({ ok: true });
    }
    if (body.action === "cancel" && body.assignmentId) {
      await cancelInvite(user, body.assignmentId);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "resend" && body.assignmentId) {
      assertOrgPermission(user, "invite_learners");
      await resendSeatInvite(user, body.assignmentId, origin);
      await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "seat_invite_resent", detail: { assignmentId: body.assignmentId } }), "Audit log");
      return NextResponse.json({ ok: true });
    }
    if (body.action === "extend") {
      if (!body.courseSlug || !body.enrolmentIds?.length) throw new Error("Choose learners to extend");
      return NextResponse.json(
        await createCheckout(
          user,
          { courseSlug: body.courseSlug, kind: "org_extension", quantity: body.enrolmentIds.length, enrolmentIds: body.enrolmentIds, months: body.months ?? 1 },
          origin,
        ),
      );
    }
    if (body.action === "billing" && body.email) {
      await saveBillingEmail(user, body.email);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "admin-invite") {
      if (!body.name || !body.email) throw new Error("Name and email are required");
      await inviteOrgAdmin(user, { name: body.name, email: body.email }, origin);
      await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "org_admin_invited", detail: { email_hash: emailHash(normaliseEmail(body.email)) } }), "Audit log");
      return NextResponse.json({ ok: true });
    }
    if (body.action === "admin-remove" && body.userId) {
      await removeOrgAdmin(user, body.userId);
      return NextResponse.json({ ok: true });
    }
    throw new Error("That action is not available");
  } catch (error) {
    return jsonError(error);
  }
}
