import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import { assertLegalTicked, findByEmail, recordLegalAcceptance } from "@/lib/accounts";
import { acceptSeat, GUEST_CART_COOKIE, mergeGuestCart, processQueues } from "@/lib/commerce";
import { activityCookie, appOrigin, jsonError, limit, viewer } from "@/lib/http";
import { authClient } from "@/lib/supabase/server";
import { forLog } from "@/lib/errors";

const bodySchema = z.object({
  token: z.string().min(10),
  username: z.string().min(3).optional(),
  password: z.string().min(8).optional(),
  acceptedTerms: z.boolean().default(false),
  acceptedPrivacy: z.boolean().default(false),
});

export async function POST(request: Request) {
  const blocked = await limit(request, "accept", 20);
  if (blocked) return blocked;
  try {
    const body = bodySchema.parse(await request.json());
    // Accepting a seat may create an account, so both boxes are required, as on the register page.
    assertLegalTicked(body);
    const user = await viewer();
    const accepted = await acceptSeat({
      token: body.token,
      user,
      username: body.username,
      password: body.password,
      origin: appOrigin(request),
    });
    const person = user ?? (await findByEmail(accepted.email));
    if (person) await recordLegalAcceptance(person.id);
    if (!accepted.lmsReady) {
      // Retry TalentLMS straight away rather than waiting for the daily cron.
      after(() => processQueues().catch((error) => console.error("Queue run after seat accept failed", forLog(error))));
    }
    const response = NextResponse.json({ ok: true });
    if (!user && body.password) {
      const supabase = await authClient();
      await supabase.auth.signInWithPassword({ email: accepted.email, password: body.password });
      const cookie = activityCookie();
      response.cookies.set(cookie.name, cookie.value, cookie.options);
      // Courses put in the cart before signing up join the new account's cart (never throws).
      const guestCart = (await cookies()).get(GUEST_CART_COOKIE)?.value;
      if (guestCart && person) {
        await mergeGuestCart(person, guestCart);
        response.cookies.delete(GUEST_CART_COOKIE);
      }
    }
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
