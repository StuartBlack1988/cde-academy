import { NextResponse } from "next/server";
import { z } from "zod";
import { cookies } from "next/headers";
import { findByUsername, loadMfaRoles, loadUser } from "@/lib/accounts";
import { GUEST_CART_COOKIE, mergeGuestCart } from "@/lib/commerce";
import { admin, logIfFailed } from "@/lib/db";
import { activityCookie, jsonError, limit, limitBy } from "@/lib/http";
import { authClient } from "@/lib/supabase/server";

const bodySchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

// A failed sign-in takes at least this long, so the reply time doesn't show whether the
// username exists (an unknown one skips the password check at Supabase).
const MIN_FAILURE_MS = 1500;

export async function POST(request: Request) {
  const blocked = await limit(request, "login", 8);
  if (blocked) return blocked;
  const started = Date.now();
  const failed = async () => {
    const wait = started + MIN_FAILURE_MS + Math.random() * 300 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    return NextResponse.json({ error: "Username or password is wrong." }, { status: 401 });
  };
  try {
    const body = bodySchema.parse(await request.json());
    const account = await findByUsername(body.username);
    if (!account) return await failed();
    // Per account as well as per IP, so guesses spread over many addresses are still slowed.
    // Shared with the register form, which also checks a password.
    const guarded = await limitBy(`password-check:${account.id}`, 10);
    if (guarded) return guarded;
    const supabase = await authClient();
    const signed = await supabase.auth.signInWithPassword({
      email: account.email,
      password: body.password,
    });
    if (signed.error) {
      await logIfFailed(admin().from("audit_log").insert({ actor_id: account.id, action: "sign_in_failed", detail: {} }), "Audit log");
      return await failed();
    }
    if (!account.emailConfirmed) {
      await supabase.auth.signOut();
      return NextResponse.json(
        { error: "Set your password from the email we sent before you log in." },
        { status: 403 },
      );
    }
    await logIfFailed(admin().from("audit_log").insert({ actor_id: account.id, action: "signed_in", detail: {} }), "Audit log");
    // Roles that need two-step sign-in finish with a code from an authenticator app (or set one up) on /mfa.
    let mfa: "enrol" | "verify" | null = null;
    const mfaRoles = await loadMfaRoles();
    if (account.roles.some((role) => mfaRoles.includes(role))) {
      const { data: level } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      mfa = level?.nextLevel === "aal2" ? "verify" : "enrol";
    }
    // Courses put in the cart before logging in join the person's cart (never throws).
    const guestCart = (await cookies()).get(GUEST_CART_COOKIE)?.value;
    if (guestCart) {
      const user = await loadUser(account.id);
      if (user) await mergeGuestCart(user, guestCart);
    }
    const response = NextResponse.json({ roles: account.roles, mfa });
    const cookie = activityCookie();
    response.cookies.set(cookie.name, cookie.value, cookie.options);
    if (guestCart) response.cookies.delete(GUEST_CART_COOKIE);
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
