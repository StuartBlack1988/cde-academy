import { timingSafeEqual } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { randomToken } from "@/lib/crypto";
import { appOrigin, viewer } from "@/lib/http";
import { exchangeXeroCode } from "@/lib/xero";

const STATE_COOKIE = "xero_oauth_state";
const COOKIE_PATH = "/api/admin/xero";

/**
 * Connects Xero. The first visit sends the admin to Xero with a random `state`, kept in a cookie;
 * Xero's callback is accepted only with that same state, so a link carrying someone else's
 * authorisation code can't connect their Xero organisation to this site.
 */
export async function GET(request: NextRequest) {
  const user = await viewer();
  if (!user?.roles.includes("admin")) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const redirectUri = `${appOrigin(request)}/api/admin/xero`;
  if (!code) {
    if (url.searchParams.get("error")) {
      return NextResponse.redirect(new URL("/admin?tab=system", request.url));
    }
    const state = randomToken();
    const params = new URLSearchParams({
      response_type: "code",
      client_id: process.env.XERO_CLIENT_ID ?? "",
      redirect_uri: redirectUri,
      scope: "offline_access accounting.transactions accounting.contacts accounting.settings",
      state,
    });
    const response = NextResponse.redirect(`https://login.xero.com/identity/connect/authorize?${params}`);
    response.cookies.set(STATE_COOKIE, state, {
      httpOnly: true,
      // Lax so the cookie comes back on Xero's top-level redirect to the callback.
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: COOKIE_PATH,
      maxAge: 10 * 60,
    });
    return response;
  }
  const expected = request.cookies.get(STATE_COOKIE)?.value ?? "";
  const given = url.searchParams.get("state") ?? "";
  if (!expected || !sameString(expected, given)) {
    const refused = NextResponse.json(
      { error: "This Xero sign-in didn't start here, or took over 10 minutes. Start again from the System tab." },
      { status: 400 },
    );
    refused.cookies.delete({ name: STATE_COOKIE, path: COOKIE_PATH });
    return refused;
  }
  await exchangeXeroCode(code, redirectUri);
  const done = NextResponse.redirect(new URL("/admin?tab=system&xero=connected", request.url));
  done.cookies.delete({ name: STATE_COOKIE, path: COOKIE_PATH });
  return done;
}

function sameString(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
