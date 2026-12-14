import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const IDLE_MS = 15 * 60 * 1000;
const TOUCH_MS = 60 * 1000;

const PUBLIC_PREFIXES = [
  "/courses",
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

export async function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.match(/\.(svg|png|jpg|ico)$/)
  ) {
    return NextResponse.next();
  }

  const now = Date.now();
  const last = Number(request.cookies.get("cde_active")?.value ?? "0");
  const idle = last > 0 && now - last > IDLE_MS;
  if (idle && !pathname.startsWith("/api/payfast") && !pathname.startsWith("/api/cron")) {
    const idleLogin = new URL("/login?reason=idle", request.url);
    if (!isPublic(pathname)) idleLogin.searchParams.set("next", pathname + request.nextUrl.search);
    const redirect = NextResponse.redirect(idleLogin);
    if (pathname.startsWith("/api/")) {
      const denied = NextResponse.json({ error: "Your session ended after 15 minutes of inactivity." }, { status: 401 });
      clearSession(request, denied);
      return denied;
    }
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
    response.cookies.set("cde_active", String(now), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: IDLE_MS / 1000,
    });
  }
  return response;
}

function clearSession(request: NextRequest, response: NextResponse) {
  for (const cookie of request.cookies.getAll()) {
    if (cookie.name.startsWith("sb-") || cookie.name === "cde_active") {
      response.cookies.delete(cookie.name);
    }
  }
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
