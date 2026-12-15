/** An organisation's admins and their permissions. */
import { type AppUser, assertOrgPermission, createProfile } from "../accounts";
import { emailHash, encryptString, normaliseEmail, randomPassword } from "../crypto";
import { admin, logIfFailed, must } from "../db";
import { clientAdminAddedEmail } from "../emails";
import { internal } from "../errors";
import { sendMail } from "../mailer";
import { cleanPermissions, coverageProblem, DEFAULT_NEW_ADMIN_PERMISSIONS, type OrgPermission, permissionsOnlyHeldBy } from "../org-permissions";
import { loadByEmail, organisationName } from "./shared";

export async function inviteOrgAdmin(
  actor: AppUser,
  input: { name: string; email: string; permissions?: OrgPermission[] },
  origin: string,
) {
  assertOrgPermission(actor, "org_settings");
  if (!actor.organisationId) throw new Error("Organisation portal only");
  const permissions = input.permissions ? cleanPermissions(input.permissions) : DEFAULT_NEW_ADMIN_PERMISSIONS;
  const email = normaliseEmail(input.email);
  const existing = await loadByEmail(email);
  if (existing?.organisationId && existing.organisationId !== actor.organisationId) {
    throw new Error("That person already administers another organisation");
  }
  if (existing) {
    if (!existing.roles.includes("client")) {
      await must(admin().from("user_roles").insert({ user_id: existing.id, role: "client" }), "Could not add the admin");
    }
    if (!existing.organisationId) {
      await must(admin().from("organisation_members").insert({ user_id: existing.id, organisation_id: actor.organisationId, permissions }), "Could not add the admin");
    }
    await sendMail({
      to: existing.email,
      ...clientAdminAddedEmail({ organisation: (await organisationName(actor.organisationId)) ?? "your organisation", origin }),
    });
    return;
  }
  const created = await admin().auth.admin.createUser({ email, password: randomPassword(), email_confirm: false });
  if (created.error || !created.data.user) throw new Error(created.error?.message ?? "Could not invite");
  const username = email.split("@")[0].replace(/[^a-z0-9._-]/g, "") + created.data.user.id.slice(0, 4);
  await createProfile(created.data.user.id, { username, name: input.name.trim(), email }, ["client"]);
  await must(
    admin().from("organisation_members").insert({ user_id: created.data.user.id, organisation_id: actor.organisationId, permissions }),
    "Could not add the admin",
  );
  const { sendSetPassword } = await import("../accounts");
  await sendSetPassword(email, input.name.trim(), origin, "client-admin-invite", {
    username,
    organisation: await organisationName(actor.organisationId),
  });
}

export async function removeOrgAdmin(actor: AppUser, userId: string): Promise<void> {
  assertOrgPermission(actor, "org_settings");
  if (!actor.organisationId) throw new Error("Organisation portal only");
  if (userId === actor.id) throw new Error("You cannot remove yourself");
  const members = await orgMembers(actor.organisationId);
  if (members.length < 2) throw new Error("An organisation needs at least one admin");
  const problem = coverageProblem(members, { userId, permissions: null });
  if (problem) throw new Error(problem);
  const { data: member } = await admin().from("organisation_members").select("user_id").eq("user_id", userId).eq("organisation_id", actor.organisationId).maybeSingle();
  if (!member) throw new Error("That person is not an admin here");
  await must(admin().from("organisation_members").delete().eq("user_id", userId), "Could not remove the admin");
  await must(admin().from("user_roles").delete().eq("user_id", userId).eq("role", "client"), "Could not remove the admin");
}

/** The organisation's admins and what each may do. */
export async function orgMembers(orgId: string): Promise<{ userId: string; permissions: OrgPermission[] }[]> {
  const { data } = await admin().from("organisation_members").select("user_id, permissions").eq("organisation_id", orgId);
  return (data ?? []).map((row) => ({ userId: row.user_id as string, permissions: cleanPermissions((row.permissions as string[]) ?? []) }));
}

/** Turns an organisation admin's permissions on or off. Needs Organisation settings, and someone must keep it. */
export async function setOrgAdminPermissions(actor: AppUser, userId: string, permissions: OrgPermission[]): Promise<void> {
  assertOrgPermission(actor, "org_settings");
  const orgId = actor.organisationId as string;
  const members = await orgMembers(orgId);
  if (!members.some((member) => member.userId === userId)) throw new Error("That person is not an admin here");
  const next = cleanPermissions(permissions);
  const problem = coverageProblem(members, { userId, permissions: next });
  if (problem) throw new Error(problem);
  const { error } = await admin().from("organisation_members").update({ permissions: next }).eq("user_id", userId).eq("organisation_id", orgId);
  if (error) throw internal(error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: actor.id, action: "org_permissions", detail: { userId, permissions: next } }), "Audit log");
}

/** Before leaving, gives another admin every permission that only the actor holds. */
export async function handOverPermissions(actor: AppUser, userId: string): Promise<OrgPermission[]> {
  assertOrgPermission(actor, "org_settings");
  if (userId === actor.id) throw new Error("Choose another admin.");
  const orgId = actor.organisationId as string;
  const members = await orgMembers(orgId);
  const target = members.find((member) => member.userId === userId);
  if (!target) throw new Error("That person is not an admin here");
  const given = permissionsOnlyHeldBy(members, actor.id);
  const next = cleanPermissions([...target.permissions, ...given]);
  const { error } = await admin().from("organisation_members").update({ permissions: next }).eq("user_id", userId).eq("organisation_id", orgId);
  if (error) throw internal(error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: actor.id, action: "org_permissions_handover", detail: { userId, given } }), "Audit log");
  return given;
}

export async function saveBillingEmail(user: AppUser, email: string): Promise<void> {
  assertOrgPermission(user, "org_settings");
  if (!user.organisationId) throw new Error("Organisation portal only");
  const normal = normaliseEmail(email);
  await must(
    admin()
      .from("organisations")
      .update({ billing_email_ciphertext: encryptString(normal), billing_email_hash: emailHash(normal) })
      .eq("id", user.organisationId),
    "Could not save the billing email",
  );
}
