import { NextResponse } from "next/server";
import { z } from "zod";
import { acceptSeat } from "@/lib/commerce";
import { activityCookie, jsonError, viewer } from "@/lib/http";
import { authClient } from "@/lib/supabase/server";

const bodySchema = z.object({
  token: z.string().min(10),
  username: z.string().min(3).optional(),
  password: z.string().min(8).optional(),
});

export async function POST(request: Request) {
  try {
    const body = bodySchema.parse(await request.json());
    const user = await viewer();
    const accepted = await acceptSeat({
      token: body.token,
      user,
      username: body.username,
      password: body.password,
      origin: new URL(request.url).origin,
    });
    const response = NextResponse.json({ ok: true });
    if (!user && body.password) {
      const supabase = await authClient();
      await supabase.auth.signInWithPassword({ email: accepted.email, password: body.password });
      const cookie = activityCookie();
      response.cookies.set(cookie.name, cookie.value, cookie.options);
    }
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
