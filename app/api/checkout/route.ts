import { NextResponse } from "next/server";
import { z } from "zod";
import { createCheckout } from "@/lib/commerce";
import { noticeEmail } from "@/lib/emails";
import { sendMail } from "@/lib/mailer";
import { appOrigin, jsonError, limit, viewer } from "@/lib/http";

const bodySchema = z.object({
  courseSlug: z.string().min(1),
  kind: z.enum(["individual", "seats", "individual_extension", "org_extension"]),
  quantity: z.number().int().positive().max(1000).default(1),
  enrolmentIds: z.array(z.string().uuid()).optional(),
  months: z.number().int().positive().max(24).optional(),
});

export async function POST(request: Request) {
  const blocked = await limit(request, "checkout", 20);
  if (blocked) return blocked;
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    const body = bodySchema.parse(await request.json());
    const result = await createCheckout(user, body, appOrigin(request));
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Checkout failed";
    if (message.includes("already enrolled")) {
      await sendMail({
        to: user.email,
        ...noticeEmail({ subject: "You are already enrolled", heading: "Already enrolled", message, origin: appOrigin(request) }),
      }).catch(() => undefined);
    }
    return jsonError(error);
  }
}
