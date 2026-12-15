import { NextResponse } from "next/server";
import { z } from "zod";
import { admin, logIfFailed } from "@/lib/db";
import { internal } from "@/lib/errors";
import { activityCookie, jsonError, limitBy, viewer } from "@/lib/http";
import { authClient } from "@/lib/supabase/server";

// Two-step sign-in (POPIA s 19) for the roles that need it (Admin, and any other chosen on the
// profile's Admin → Authentication): set up an authenticator app, then enter its six-digit code.
// Passing it raises the session to aal2, which viewer() needs before it grants those roles.

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("enrol") }),
  z.object({ action: z.literal("verify"), code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app."), factorId: z.string().uuid().optional() }),
]);

export async function POST(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    if (!user.mfaPending) throw new Error("There is nothing to verify for this account.");
    const body = bodySchema.parse(await request.json());
    const supabase = await authClient();
    const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
    if (listError) throw internal(listError, "Could not check your sign-in methods. Try again.");

    if (body.action === "enrol") {
      if (factors.totp.length > 0) throw new Error("An authenticator app is already set up. Enter a code from it.");
      // An earlier set-up that was never finished.
      for (const factor of factors.all.filter((item) => item.status === "unverified")) {
        await supabase.auth.mfa.unenroll({ factorId: factor.id });
      }
      const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "CDE Academy", issuer: "CDE Academy" });
      if (error || !data) throw internal(error ?? new Error("No factor returned"), "Could not start the set-up. Try again.");
      return NextResponse.json({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    }

    const blocked = await limitBy(`mfa:${user.id}`, 10);
    if (blocked) return blocked;
    const enrolling = user.mfaPending === "enrol";
    const factorId = enrolling ? body.factorId : factors.totp[0]?.id;
    if (!factorId || (enrolling && !factors.all.some((item) => item.id === factorId))) throw new Error("Start the set-up again.");
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: body.code });
    if (error) {
      await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "mfa_failed", detail: {} }), "Audit log");
      throw new Error("That code isn't right, or it has expired. Codes change every 30 seconds.");
    }
    await logIfFailed(
      admin().from("audit_log").insert({ actor_id: user.id, action: enrolling ? "mfa_enrolled" : "mfa_verified", detail: {} }),
      "Audit log",
    );
    const response = NextResponse.json({ ok: true });
    const cookie = activityCookie();
    response.cookies.set(cookie.name, cookie.value, cookie.options);
    return response;
  } catch (error) {
    return jsonError(error);
  }
}
