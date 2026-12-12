import { NextResponse } from "next/server";
import { z } from "zod";
import { confirmPassword } from "@/lib/accounts";
import { activityCookie, jsonError, limit } from "@/lib/http";
import { authClient } from "@/lib/supabase/server";

const bodySchema = z.object({
  tokenHash: z.string().min(10),
  password: z.string().min(8),
});

export async function POST(request: Request) {
  const blocked = limit(request, "password", 8);
  if (blocked) return blocked;
  try {
    const body = bodySchema.parse(await request.json());
    const user = await confirmPassword({ ...body, origin: new URL(request.url).origin });
    const supabase = await authClient();
    await supabase.auth.signInWithPassword({ email: user.email, password: body.password });
    const response = NextResponse.json({ roles: user.roles });
    const cookie = activityCookie();
    response.cookies.set(cookie.name, cookie.value, cookie.options);
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
