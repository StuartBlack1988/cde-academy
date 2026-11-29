import { NextResponse } from "next/server";
import { z } from "zod";
import { findByUsername } from "@/lib/accounts";
import { activityCookie, jsonError, limit } from "@/lib/http";
import { authClient } from "@/lib/supabase/server";

const bodySchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

export async function POST(request: Request) {
  const blocked = limit(request, "login", 8);
  if (blocked) return blocked;
  try {
    const body = bodySchema.parse(await request.json());
    const account = await findByUsername(body.username);
    if (!account) return NextResponse.json({ error: "Username or password is wrong." }, { status: 401 });
    const supabase = await authClient();
    const signed = await supabase.auth.signInWithPassword({
      email: account.email,
      password: body.password,
    });
    if (signed.error) return NextResponse.json({ error: "Username or password is wrong." }, { status: 401 });
    if (!account.emailConfirmed) {
      await supabase.auth.signOut();
      return NextResponse.json(
        { error: "Set your password from the email we sent before you log in." },
        { status: 403 },
      );
    }
    const response = NextResponse.json({ roles: account.roles });
    const cookie = activityCookie();
    response.cookies.set(cookie.name, cookie.value, cookie.options);
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
