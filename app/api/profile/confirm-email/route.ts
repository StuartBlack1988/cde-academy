import { NextResponse } from "next/server";
import { z } from "zod";
import { appOrigin, jsonError, limit } from "@/lib/http";
import { confirmEmailChange } from "@/lib/profile";

const bodySchema = z.object({ token: z.string().min(10).max(200) });

/** Public: the link in the confirmation email may be opened while signed out or on another device. */
export async function POST(request: Request) {
  const blocked = await limit(request, "confirm-email", 10);
  if (blocked) return blocked;
  try {
    const { token } = bodySchema.parse(await request.json());
    const { email } = await confirmEmailChange(token, appOrigin(request));
    return NextResponse.json({ message: `Your email is now ${email}.` });
  } catch (error) {
    return jsonError(error);
  }
}
