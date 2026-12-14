import { after, NextResponse } from "next/server";
import { z } from "zod";
import { acceptSeat, processQueues } from "@/lib/commerce";
import { activityCookie, appOrigin, jsonError, limit, viewer } from "@/lib/http";
import { authClient } from "@/lib/supabase/server";

const bodySchema = z.object({
  token: z.string().min(10),
  username: z.string().min(3).optional(),
  password: z.string().min(8).optional(),
});

export async function POST(request: Request) {
  const blocked = await limit(request, "accept", 20);
  if (blocked) return blocked;
  try {
    const body = bodySchema.parse(await request.json());
    const user = await viewer();
    const accepted = await acceptSeat({
      token: body.token,
      user,
      username: body.username,
      password: body.password,
      origin: appOrigin(request),
    });
    if (!accepted.lmsReady) {
      // Retry TalentLMS straight away rather than waiting for the daily cron.
      after(() => processQueues().catch((error) => console.error("Queue run after seat accept failed", error)));
    }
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
