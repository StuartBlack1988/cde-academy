// The idle timeout. Imported by middleware, so keep this free of server-only imports.

export const ACTIVITY_COOKIE = "cde_active";

/** Signed-in sessions end after this long without a request. */
export const IDLE_MS = 15 * 60 * 1000;

/**
 * The cookie must outlive the idle window: it holds the time of the last request, and the
 * middleware can only see that a session went idle if the old timestamp is still there.
 */
export const ACTIVITY_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export function activityCookie(now = Date.now()) {
  return {
    name: ACTIVITY_COOKIE,
    value: String(now),
    options: {
      httpOnly: true,
      sameSite: "lax" as const,
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: ACTIVITY_COOKIE_MAX_AGE_SECONDS,
    },
  };
}
