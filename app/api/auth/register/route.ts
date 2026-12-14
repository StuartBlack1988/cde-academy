import { NextResponse } from "next/server";
import { z } from "zod";
import { EmailRegisteredError, registerAccount } from "@/lib/accounts";
import { jsonError, limit } from "@/lib/http";

const bodySchema = z.object({
  role: z.enum(["client", "student"]),
  name: z.string().min(1),
  email: z.string().email(),
  username: z.string().min(3).max(40),
  password: z.string().optional(),
  organisationName: z.string().optional(),
  referralSourceId: z.string().uuid().optional(),
  referralDetail: z.string().max(200).optional(),
});

export async function POST(request: Request) {
  const blocked = limit(request, "register", 8);
  if (blocked) return blocked;
  try {
    const body = bodySchema.parse(await request.json());
    if (body.role === "client" && !body.organisationName?.trim()) {
      throw new Error("Enter the organisation name.");
    }
    const origin = new URL(request.url).origin;
    const result = await registerAccount({ ...body, origin });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof EmailRegisteredError) {
      return NextResponse.json(
        { error: error.message, code: "email_registered", hasRole: error.hasRole },
        { status: 409 },
      );
    }
    return jsonError(error);
  }
}
