import { NextResponse } from "next/server";
import { z } from "zod";
import { requestPasswordEmail } from "@/lib/accounts";
import { appOrigin, jsonError, limit } from "@/lib/http";

const bodySchema = z.object({ identifier: z.string().min(1) });

export async function POST(request: Request) {
  const blocked = await limit(request, "forgot", 5);
  if (blocked) return blocked;
  try {
    const body = bodySchema.parse(await request.json());
    await requestPasswordEmail(body.identifier, appOrigin(request));
    return NextResponse.json({
      message: "If an account matches, a password link is on its way to the email address we hold.",
    });
  } catch (error) {
    return jsonError(error);
  }
}
