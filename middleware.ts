import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { ACTIVITY_COOKIE, activityCookie, IDLE_MS, startsSession } from "@/lib/activity";
import { contentSecurityPolicy, createNonce } from "@/lib/csp";

const TOUCH_MS = 60 * 1000;

const PUBLIC_PREFIXES = [
  "/courses",
  "/resources",
  "/cart",
  "/api/cart",
  "/login",
  "/register",
  "/forgot-password",
  "/set-password",
  "/privacy",
  "/terms",
  "/disclaimer",
  "/accept",
  "/confirm-email",
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/forgot",
  "/api/auth/password",
  "/api/payfast/itn",
  "/api/cron",
  "/api/accept",
  "/api/profile/confirm-email",
];

function isPublic(pathname: string): boolean {
  if (pathname === "/") return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

/**
 * Gives every response a Content-Security-Policy with a fresh nonce. The policy also goes on the
 * request, where Next.js reads the nonce and adds it to the scripts it renders.
 */
export async function middleware(request: NextRequest) {
  const nonce = createNonce();
  const policy = contentSecurityPolicy(nonce);
  request.headers.set("x-nonce", nonce);
  request.headers.set("content-security-policy", policy);
  const response = await gate(request);
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

async function gate(request: NextRequest): Promise<NextResponse> {
  const pathname = request.nextUrl.pathname;
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.match(/\.(svg|png|jpg|ico)$/)
  ) {
    return NextResponse.next();
  }

  const now = Date.now();
  const last = Number(request.cookies.get(ACTIVITY_COOKIE)?.value ?? "0");
  const idle = last > 0 && now - last > IDLE_MS;
  if (idle && !pathname.startsWith("/api/payfast") && !pathname.startsWith("/api/cron")) {
    if (pathname.startsWith("/api/") && !startsSession(pathname)) {
      const denied = NextResponse.json({ error: "Your session ended after 15 minutes of inactivity." }, { status: 401 });
      clearSession(request, denied);
      return denied;
    }
    if (isPublic(pathname)) {
      // A public page still opens, signed out, and logging in starts afresh.
      const names = request.cookies.getAll().map((cookie) => cookie.name).filter(isSessionCookie);
      names.forEach((name) => request.cookies.delete(name));
      const signedOut = NextResponse.next({ request });
      names.forEach((name) => signedOut.cookies.delete(name));
      return signedOut;
    }
    const idleLogin = new URL("/login?reason=idle", request.url);
    idleLogin.searchParams.set("next", pathname + request.nextUrl.search);
    const redirect = NextResponse.redirect(idleLogin);
    clearSession(request, redirect);
    return redirect;
  }

  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) {
    if (!isPublic(pathname) && !pathname.startsWith("/api/cron")) {
      return NextResponse.redirect(new URL("/login", request.url));
    }
    return response;
  }

  const supabase = createServerClient(url, anon, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookies) {
        cookies.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookies.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  // getClaims refreshes the session like getUser, but checks the JWT locally when the project
  // signs with asymmetric keys, instead of calling Supabase Auth on every request. Pages and
  // API routes still call viewer(), which asks Supabase Auth, before showing or changing data.
  const { data } = await supabase.auth.getClaims();
  const user = data?.claims?.sub ? data.claims : null;
  if (!user && !isPublic(pathname)) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Sign in required" }, { status: 401 });
    }
    const login = new URL("/login", request.url);
    // Keep the query too, so links such as /admin?tab=system&run=… land on the right tab after logging in.
    login.searchParams.set("next", pathname + request.nextUrl.search);
    return NextResponse.redirect(login);
  }
  // Background refreshes (e.g. the admin Connections tab) don't count as activity, so the idle timeout still applies.
  const background = request.headers.get("x-cde-background") === "1";
  if (user && !background && (!last || now - last > TOUCH_MS)) {
    const cookie = activityCookie(now);
    response.cookies.set(cookie.name, cookie.value, cookie.options);
  }
  return response;
}

function clearSession(request: NextRequest, response: NextResponse) {
  for (const cookie of request.cookies.getAll()) {
    if (isSessionCookie(cookie.name)) response.cookies.delete(cookie.name);
  }
}

function isSessionCookie(name: string): boolean {
  return name.startsWith("sb-") || name === ACTIVITY_COOKIE;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
