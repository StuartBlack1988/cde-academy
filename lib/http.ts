import { createHash, timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { cache } from "react";
import { ZodError } from "zod";
import { loadMfaRoles, loadUser, type AppUser } from "./accounts";
import { admin, isSupabaseConfigured } from "./db";
import { forLog, GENERIC_ERROR, InternalError } from "./errors";
import { rateLimit } from "./rate-limit";
import { authClient } from "./supabase/server";

export { activityCookie } from "./activity";

// Cached per request, so a page and its layout or helpers that each ask share one lookup.
export const viewer = cache(async (): Promise<AppUser | null> => {
  if (!isSupabaseConfigured()) return null;
  const supabase = await authClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const [user, mfaRoles] = await Promise.all([loadUser(data.user.id), loadMfaRoles()]);
  // A deleted account's session is never treated as signed in.
  if (!user || user.deleted) return null;
  // Roles chosen on the profile's Admin → Authentication (Admin unless changed) count only after two-step sign-in (/mfa).
  const held = user.roles.filter((role) => mfaRoles.includes(role));
  if (held.length === 0) return user;
  const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (level?.currentLevel === "aal2") return user;
  return {
    ...user,
    roles: user.roles.filter((role) => !held.includes(role)),
    mfaPending: level?.nextLevel === "aal2" ? "verify" : "enrol",
    mfaHeld: held,
  };
});

/**
 * The error as JSON. Messages written for people pass through; database and integration detail
 * (InternalError) goes to the log only, and a malformed request gets its first problem in words.
 */
export function jsonError(error: unknown, status = 400) {
  if (error instanceof InternalError) {
    console.error(forLog(error));
    return NextResponse.json({ error: error.publicMessage }, { status: 500 });
  }
  if (error instanceof ZodError) {
    const issue = error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(".")}: ` : "";
    return NextResponse.json({ error: issue ? `${where}${issue.message}` : "That request was not valid." }, { status });
  }
  if (error instanceof Error) return NextResponse.json({ error: error.message }, { status });
  console.error(forLog(error));
  return NextResponse.json({ error: GENERIC_ERROR }, { status: 500 });
}

/**
 * The site's own address for links in emails and for Payfast's return and notify URLs. APP_URL,
 * so a forged Host header can't put another domain in a password link; the request's own origin
 * only where APP_URL isn't set (e.g. a preview deployment).
 */
export function appOrigin(request: Request): string {
  return configuredOrigin() || new URL(request.url).origin;
}

/** APP_URL without a trailing slash, or "" when it isn't set: for pages, which have no request to fall back on. */
export function configuredOrigin(): string {
  return process.env.APP_URL?.trim().replace(/\/$/, "") ?? "";
}

/** Vercel cron's `Authorization: Bearer $CRON_SECRET`, compared in constant time. */
export function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") ?? "";
  if (!secret) return false;
  const expected = createHash("sha256").update(`Bearer ${secret}`).digest();
  const given = createHash("sha256").update(header).digest();
  return timingSafeEqual(expected, given);
}

const WINDOW_MS = 15 * 60 * 1000;

/** The caller's IP as Vercel reports it; "local" in development. Hash it before storing it. */
export function clientIp(request: Request): string {
  return (
    request.headers.get("x-real-ip")?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local"
  );
}

/** Limits a bucket per client IP: at most `max` requests in 15 minutes. */
export function limit(request: Request, bucket: string, max = 10): Promise<NextResponse | null> {
  return limitBy(`${bucket}:${clientIp(request)}`, max);
}

/**
 * Limits any key (an IP, an account) across every server instance, using the rate_limits table.
 * Falls back to this instance's memory if the database can't be reached.
 */
export async function limitBy(key: string, max: number, windowMs = WINDOW_MS): Promise<NextResponse | null> {
  // Keys can hold IP addresses or emails; only a hash is stored.
  const hashed = createHash("sha256").update(key).digest("hex");
  let allowed: boolean;
  try {
    if (!isSupabaseConfigured()) throw new Error("Supabase is not configured");
    const { data, error } = await admin().rpc("rate_limit_hit", {
      p_key: hashed,
      p_max: max,
      p_window_seconds: Math.round(windowMs / 1000),
    });
    if (error) throw new Error(error.message);
    allowed = data === true;
  } catch (error) {
    if (isSupabaseConfigured()) console.error("Rate limiter fell back to memory", error instanceof Error ? error.message : error);
    allowed = rateLimit(hashed, max, windowMs);
  }
  return allowed ? null : NextResponse.json({ error: "Too many attempts. Wait a few minutes and try again." }, { status: 429 });
}
