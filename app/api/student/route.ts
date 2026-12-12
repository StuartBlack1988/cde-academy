import { NextResponse } from "next/server";
import { z } from "zod";
import { assertRole, createCheckout, requestRefund, requestSeatExtension } from "@/lib/commerce";
import { jsonError, limit, viewer } from "@/lib/http";

const bodySchema = z.object({
  action: z.enum(["extend", "refund", "request-extension"]),
  enrolmentId: z.string().uuid(),
  months: z.number().int().positive().max(24).optional(),
  courseSlug: z.string().optional(),
});

export async function POST(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    assertRole(user, "student");
    const body = bodySchema.parse(await request.json());
    if (body.action === "refund") {
      await requestRefund(user, body.enrolmentId);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "request-extension") {
      // Each request emails the organisation's admins, so keep it from becoming a spam button.
      const blocked = limit(request, `extension-request:${user.id}`, 3);
      if (blocked) return blocked;
      await requestSeatExtension(user, body.enrolmentId, new URL(request.url).origin);
      return NextResponse.json({ ok: true, message: "Request sent to your organisation" });
    }
    if (!body.courseSlug) throw new Error("Course is missing");
    const checkout = await createCheckout(
      user,
      {
        courseSlug: body.courseSlug,
        kind: "individual_extension",
        quantity: body.months ?? 1,
        months: body.months ?? 1,
        enrolmentIds: [body.enrolmentId],
      },
      new URL(request.url).origin,
    );
    return NextResponse.json(checkout);
  } catch (error) {
    return jsonError(error);
  }
}
