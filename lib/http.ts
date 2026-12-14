import { NextResponse } from "next/server";
import { cache } from "react";
import { loadUser, type AppUser } from "./accounts";
import { isSupabaseConfigured } from "./db";
import { rateLimit } from "./rate-limit";
import { authClient } from "./supabase/server";

// Cached per request, so a page and its layout or helpers that each ask share one lookup.
export const viewer = cache(async (): Promise<AppUser | null> => {
  if (!isSupabaseConfigured()) return null;
  const supabase = await authClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const user = await loadUser(data.user.id);
  // A deleted account's session is never treated as signed in.
  return user && !user.deleted ? user : null;
});

export function jsonError(error: unknown, status = 400) {
  const message = error instanceof Error ? error.message : "Something went wrong";
  return NextResponse.json({ error: message }, { status });
}

export function limit(request: Request, bucket: string, max = 10): NextResponse | null {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "local";
  if (!rateLimit(`${bucket}:${ip}`, max, 15 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many attempts. Wait a few minutes and try again." }, { status: 429 });
  }
  return null;
}

export function activityCookie() {
  return {
    name: "cde_active",
    value: String(Date.now()),
    options: {
      httpOnly: true,
      sameSite: "lax" as const,
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 15 * 60,
    },
  };
}
