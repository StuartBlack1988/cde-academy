import { NextResponse } from "next/server";
import { z } from "zod";
import { registerAccount } from "@/lib/accounts";
import { normaliseEmail } from "@/lib/crypto";
import { appOrigin, jsonError, limit, limitBy } from "@/lib/http";

const bodySchema = z.object({
  role: z.enum(["client", "student"]),
  name: z.string().min(1),
  email: z.string().email(),
  username: z.string().min(3).max(40),
  organisationName: z.string().optional(),
  referralSourceId: z.string().uuid().optional(),
  referralDetail: z.string().max(200).optional(),
  // Both boxes must be ticked; registerAccount refuses otherwise, with a message for the person.
  acceptedTerms: z.boolean().default(false),
  acceptedPrivacy: z.boolean().default(false),
});

/**
 * A new account and an email that already has one take a different amount of work. Every
 * successful reply waits until at least this long after the request arrived (plus a little
 * jitter), so the time taken doesn't reveal which emails are registered.
 */
const MIN_REPLY_MS = 2500;

export async function POST(request: Request) {
  const started = Date.now();
  const blocked = await limit(request, "register", 8);
  if (blocked) return blocked;
  try {
    const body = bodySchema.parse(await request.json());
    if (body.role === "client" && !body.organisationName?.trim()) {
      throw new Error("Enter the organisation name.");
    }
    // Every attempt emails the address, so cap them per address as well as per IP.
    const perEmail = await limitBy(`register-email:${normaliseEmail(body.email)}`, 3, 60 * 60 * 1000);
    if (perEmail) return perEmail;
    const result = await registerAccount({ ...body, origin: appOrigin(request) });
    const wait = started + MIN_REPLY_MS + Math.random() * 400 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    return NextResponse.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
