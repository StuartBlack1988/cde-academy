import { NextResponse } from "next/server";
import { z } from "zod";
import { inviteOrgAdmin, removeOrgAdmin } from "@/lib/commerce";
import { jsonError, limit, viewer } from "@/lib/http";
import {
  addRole,
  cancelEmailChange,
  removeRole,
  requestEmailChange,
  saveName,
  saveNotificationEmail,
  saveOrganisation,
  saveRegistration,
} from "@/lib/profile";

const role = z.enum(["admin", "client", "student"]);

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
  z.object({ action: z.literal("org-admin-invite"), name: z.string().trim().min(2, "Enter the person's name.").max(200), email: z.string().trim().email("Enter a valid email address.") }),
  z.object({ action: z.literal("org-admin-remove"), userId: z.string().uuid() }),
  z.object({ action: z.literal("notification-email"), email: z.string().max(320) }),
]);

/** Changes the signed-in person's own profile. Each action checks the role it needs. */
export async function POST(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    const parsed = bodySchema.safeParse(await request.json());
    if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "That request was not valid.");
    const body = parsed.data;
    const origin = new URL(request.url).origin;
    switch (body.action) {
      case "name":
        await saveName(user, body.name);
        return NextResponse.json({ message: "Name saved." });
      case "email": {
        // Each request sends an email, so keep it from becoming a spam button.
        const blocked = limit(request, `email-change:${user.id}`, 5);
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
        const blocked = limit(request, `org-admin-invite:${user.id}`, 10);
        if (blocked) return blocked;
        await inviteOrgAdmin(user, { name: body.name, email: body.email }, origin);
        return NextResponse.json({ message: `${body.name} was added as an organisation admin and emailed.` });
      }
      case "org-admin-remove":
        if (!user.roles.includes("client")) throw new Error("Organisation portal only");
        await removeOrgAdmin(user, body.userId);
        return NextResponse.json({ message: "Admin removed." });
      case "notification-email":
        await saveNotificationEmail(user, body.email);
        return NextResponse.json({ message: body.email.trim() ? "Notification email saved." : "Notifications will go to every admin." });
    }
  } catch (error) {
    return jsonError(error);
  }
}
