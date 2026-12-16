import { NextResponse } from "next/server";
import { z } from "zod";
import { handOverPermissions, inviteOrgAdmin, removeOrgAdmin, saveRefundAdminFee, saveRefundMaxProgress, saveRefundsEnabled, setOrgAdminPermissions } from "@/lib/commerce";
import { orgPermissionInfo } from "@/lib/org-permissions";
import { assertLegalTicked, findByEmail, inviteUser, recordLegalAcceptance } from "@/lib/accounts";
import { emailHash, normaliseEmail } from "@/lib/crypto";
import { admin, logIfFailed } from "@/lib/db";
import { appOrigin, jsonError, limit, viewer } from "@/lib/http";
import { ORG_PERMISSIONS } from "@/lib/org-permissions";
import { addReferralSource, recordReferral, removeReferralSource } from "@/lib/referrals";
import { saveFeedback } from "@/lib/feedback";
import { FEEDBACK_LIMITS } from "@/lib/feedback-math";
import { authClient } from "@/lib/supabase/server";
import {
  addRole,
  cancelEmailChange,
  deleteAccount,
  grantAdmin,
  savePlatformSettings,
  removeRole,
  requestEmailChange,
  saveName,
  saveMfaRoles,
  saveNotificationEmail,
  saveOrganisation,
  saveRegistration,
} from "@/lib/profile";

const role = z.enum(["admin", "client", "student"]);
const permissions = z.array(z.enum(ORG_PERMISSIONS)).max(ORG_PERMISSIONS.length);

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("name"), name: z.string().max(200) }),
  z.object({ action: z.literal("email"), email: z.string().trim().email("Enter a valid email address.") }),
  z.object({ action: z.literal("email-cancel") }),
  z.object({
    action: z.literal("role-add"),
    role,
    organisationName: z.string().max(200).optional(),
    billingEmail: z.string().max(320).optional(),
  }),
  z.object({ action: z.literal("role-remove"), role }),
  z.object({ action: z.literal("registration"), hpcsaNumber: z.string().max(60), nursingNumber: z.string().max(60) }),
  z.object({
    action: z.literal("organisation"),
    name: z.string().max(200),
    billingEmail: z.string().max(320),
    vatRegistered: z.boolean(),
    vatNumber: z.string().max(60),
  }),
  z.object({
    action: z.literal("org-admin-invite"),
    name: z.string().trim().min(2, "Enter the person's name.").max(200),
    email: z.string().trim().email("Enter a valid email address."),
    permissions: permissions.optional(),
  }),
  z.object({ action: z.literal("org-admin-permissions"), userId: z.string().uuid(), permissions }),
  z.object({ action: z.literal("delete-account"), confirmation: z.string().max(20) }),
  z.object({ action: z.literal("org-handover"), userId: z.string().uuid() }),
  z.object({ action: z.literal("accept-legal"), acceptedTerms: z.boolean(), acceptedPrivacy: z.boolean() }),
  z.object({ action: z.literal("referral"), sourceId: z.string().uuid().nullable(), detail: z.string().max(200).optional() }),
  z.object({
    action: z.literal("feedback"),
    enrolmentId: z.string().uuid(),
    skip: z.boolean().optional(),
    courseRating: z.number().int().min(1).max(5).nullable().optional(),
    academyRating: z.number().int().min(1).max(5).nullable().optional(),
    courseComment: z.string().max(FEEDBACK_LIMITS.comment).optional(),
    academyComment: z.string().max(FEEDBACK_LIMITS.comment).optional(),
    testimonial: z.string().max(FEEDBACK_LIMITS.testimonial).optional(),
    testimonialConsent: z.boolean().optional(),
  }),
  z.object({ action: z.literal("referral-source-add"), label: z.string().max(60), asksDetail: z.boolean() }),
  z.object({ action: z.literal("referral-source-remove"), id: z.string().uuid() }),
  z.object({ action: z.literal("refund-admin-fee"), cents: z.number().int().min(0).max(10_000_000) }),
  z.object({ action: z.literal("refunds-enabled"), enabled: z.boolean() }),
  z.object({ action: z.literal("refund-max-progress"), percent: z.number().int().min(0).max(100) }),
  z.object({
    action: z.literal("platform-settings"),
    seatHoldMonths: z.number().int(),
    holdExtensionFeeCents: z.number().int(),
    holdReinstatementFeeCents: z.number().int(),
    lapsedExtensionFeeCents: z.number().int(),
    holdExtensionMonths: z.number().int(),
    clearingCode: z.string().max(20),
    bankCode: z.string().max(20).optional(),
    salesTaxType: z.string().max(60).optional(),
  }),
  z.object({ action: z.literal("admin-grant"), userId: z.string().uuid("Choose a user from the list.") }),
  z.object({
    action: z.literal("admin-invite"),
    name: z.string().trim().min(2, "Enter the person's name.").max(200),
    email: z.string().trim().email("Enter a valid email address."),
  }),
  z.object({ action: z.literal("org-admin-remove"), userId: z.string().uuid() }),
  z.object({ action: z.literal("notification-email"), email: z.string().max(320) }),
  z.object({ action: z.literal("mfa-roles"), roles: z.array(role).max(3) }),
]);

/** Changes the signed-in person's own profile. Each action checks the role it needs. */
export async function POST(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "That request was not valid.");
    const body = parsed.data;
    const origin = appOrigin(request);
    switch (body.action) {
      case "name":
        await saveName(user, body.name);
        return NextResponse.json({ message: "Name saved." });
      case "email": {
        // Each request sends an email, so keep it from becoming a spam button.
        const blocked = await limit(request, `email-change:${user.id}`, 5);
        if (blocked) return blocked;
        return NextResponse.json({ message: await requestEmailChange(user, body.email, origin) });
      }
      case "email-cancel":
        await cancelEmailChange(user);
        return NextResponse.json({ message: "Email change cancelled." });
      case "role-add":
        return NextResponse.json({ message: await addRole(user, body.role, body) });
      case "role-remove":
        return NextResponse.json({ message: await removeRole(user, body.role) });
      case "registration":
        await saveRegistration(user, body);
        return NextResponse.json({ message: "Registration numbers saved." });
      case "organisation":
        await saveOrganisation(user, body);
        return NextResponse.json({ message: "Organisation details saved." });
      case "org-admin-invite": {
        if (!user.roles.includes("client")) throw new Error("Organisation portal only");
        const blocked = await limit(request, `org-admin-invite:${user.id}`, 10);
        if (blocked) return blocked;
        await inviteOrgAdmin(user, { name: body.name, email: body.email, permissions: body.permissions }, origin);
        await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "org_admin_invited", detail: { email_hash: emailHash(normaliseEmail(body.email)) } }), "Audit log");
        return NextResponse.json({ message: `${body.name} was added as an organisation admin and emailed.` });
      }
      case "org-admin-remove":
        if (!user.roles.includes("client")) throw new Error("Organisation portal only");
        await removeOrgAdmin(user, body.userId);
        return NextResponse.json({ message: "Admin removed." });
      case "org-admin-permissions":
        await setOrgAdminPermissions(user, body.userId, body.permissions);
        return NextResponse.json({ message: "Permissions saved." });
      case "platform-settings":
        await savePlatformSettings(user, body);
        return NextResponse.json({ message: "Settings saved." });
      case "admin-grant":
        return NextResponse.json({ message: await grantAdmin(user, body.userId, origin) });
      case "admin-invite": {
        if (!user.roles.includes("admin")) throw new Error("Admins only");
        const blocked = await limit(request, `admin-invite:${user.id}`, 10);
        if (blocked) return blocked;
        // This form is for new people; an address that's already registered is added from the other tab.
        const existing = await findByEmail(normaliseEmail(body.email));
        if (existing && !existing.deleted) {
          throw new Error(
            existing.roles.includes("admin")
              ? `${existing.name} is already an admin.`
              : `${body.email.trim()} is already registered (${existing.name}). Use “Add an existing user” instead.`,
          );
        }
        const result = await inviteUser({ name: body.name, email: body.email, roles: ["admin"] }, origin);
        await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "admin_invited", detail: { email_hash: emailHash(normaliseEmail(body.email)) } }), "Audit log");
        return NextResponse.json({ message: result.message });
      }
      case "refund-admin-fee":
        await saveRefundAdminFee(user, body.cents);
        return NextResponse.json({ message: "Refund admin fee saved. New refund calculations use it straight away." });
      case "accept-legal":
        assertLegalTicked(body);
        await recordLegalAcceptance(user.id);
        return NextResponse.json({ message: "Thank you." });
      case "referral":
        await recordReferral(user.id, { sourceId: body.sourceId, detail: body.detail });
        return NextResponse.json({ message: body.sourceId ? "Thanks for letting us know." : "No problem." });
      case "feedback": {
        const blocked = await limit(request, `feedback:${user.id}`, 20);
        if (blocked) return blocked;
        await saveFeedback(user, body.enrolmentId, body);
        return NextResponse.json({ message: body.skip ? "No problem." : "Thank you for your feedback." });
      }
      case "referral-source-add":
        await addReferralSource(user, { label: body.label, asksDetail: body.asksDetail });
        return NextResponse.json({ message: `“${body.label.trim()}” added.` });
      case "referral-source-remove":
        await removeReferralSource(user, body.id);
        return NextResponse.json({ message: "Answer removed. Earlier responses keep it in the Sources report." });
      case "org-handover": {
        const given = await handOverPermissions(user, body.userId);
        return NextResponse.json({
          message: given.length ? `Handed over: ${given.map((permission) => orgPermissionInfo[permission].label).join(", ")}.` : "They already had everything they need.",
        });
      }
      case "delete-account": {
        const blocked = await limit(request, `delete-account:${user.id}`, 5);
        if (blocked) return blocked;
        await deleteAccount(user, body.confirmation, origin);
        const supabase = await authClient();
        await supabase.auth.signOut();
        const response = NextResponse.json({ message: "Your account was deleted." });
        response.cookies.delete("cde_active");
        return response;
      }
      case "refunds-enabled":
        return NextResponse.json({ message: await saveRefundsEnabled(user, body.enabled) });
      case "refund-max-progress":
        return NextResponse.json({ message: await saveRefundMaxProgress(user, body.percent) });
      case "mfa-roles":
        return NextResponse.json({ message: await saveMfaRoles(user, body.roles) });
      case "notification-email":
        await saveNotificationEmail(user, body.email);
        return NextResponse.json({ message: body.email.trim() ? "Notification email saved." : "Notifications will go to every admin." });
    }
  } catch (error) {
    return jsonError(error);
  }
}
