import { createClient } from "@supabase/supabase-js";
import { admin } from "./db";
import {
  decryptString,
  emailHash,
  encryptString,
  normaliseEmail,
  randomPassword,
} from "./crypto";
import { passwordSetEmail, roleAddedEmail, rolesAddedEmail, setPasswordEmail, type SetPasswordReason } from "./emails";
import { sendMail } from "./mailer";
import { cleanPermissions, ORG_PERMISSIONS, orgPermissionInfo, type OrgPermission } from "./org-permissions";

export type Role = "admin" | "client" | "student";

export type AppUser = {
  id: string;
  username: string;
  name: string;
  email: string;
  emailConfirmed: boolean;
  roles: Role[];
  organisationId: string | null;
  /** What this person may do in their organisation; empty when they are not an organisation admin. */
  orgPermissions: OrgPermission[];
  /** The person deleted their account: the row stays for records but nobody can sign in as them. */
  deleted: boolean;
  /** They answered (or skipped) "How did you hear about us?", so it isn't asked again. */
  referralAnswered: boolean;
};

type ProfileRow = {
  id: string;
  username: string;
  name_ciphertext: string;
  email_ciphertext: string;
  email_hash: string;
  email_confirmed: boolean;
  deleted_at?: string | null;
  referral_answered_at?: string | null;
};

type MemberRow = { organisation_id: unknown; permissions?: unknown };

export async function loadUser(id: string): Promise<AppUser | null> {
  const [{ data: profile }, { data: roles }, { data: member }] = await Promise.all([
    admin().from("profiles").select("*").eq("id", id).maybeSingle(),
    admin().from("user_roles").select("role").eq("user_id", id),
    admin().from("organisation_members").select("organisation_id, permissions").eq("user_id", id).maybeSingle(),
  ]);
  if (!profile) return null;
  return toAppUser(profile as ProfileRow, roles ?? [], member as MemberRow | null);
}

/** Loads many users in three queries, in the order of `ids`, skipping any without a profile. */
export async function loadUsers(ids: string[]): Promise<AppUser[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const [{ data: profiles }, { data: roles }, { data: members }] = await Promise.all([
    admin().from("profiles").select("*").in("id", unique),
    admin().from("user_roles").select("user_id, role").in("user_id", unique),
    admin().from("organisation_members").select("user_id, organisation_id, permissions").in("user_id", unique),
  ]);
  const byId = new Map(((profiles ?? []) as ProfileRow[]).map((row) => [row.id, row]));
  const users: AppUser[] = [];
  for (const id of unique) {
    const profile = byId.get(id);
    if (!profile) continue;
    users.push(
      toAppUser(
        profile,
        (roles ?? []).filter((row) => row.user_id === id),
        ((members ?? []).find((row) => row.user_id === id) as MemberRow | undefined) ?? null,
      ),
    );
  }
  return users;
}

async function hydrate(profile: ProfileRow): Promise<AppUser> {
  const [{ data: roles }, { data: member }] = await Promise.all([
    admin().from("user_roles").select("role").eq("user_id", profile.id),
    admin().from("organisation_members").select("organisation_id, permissions").eq("user_id", profile.id).maybeSingle(),
  ]);
  return toAppUser(profile, roles ?? [], member as MemberRow | null);
}

function toAppUser(profile: ProfileRow, roles: { role: unknown }[], member: MemberRow | null): AppUser {
  const organisationId = (member?.organisation_id as string | undefined) ?? null;
  return {
    id: profile.id,
    username: profile.username,
    name: decryptString(profile.name_ciphertext),
    email: decryptString(profile.email_ciphertext),
    emailConfirmed: profile.email_confirmed,
    roles: roles.map((row) => row.role as Role),
    organisationId,
    orgPermissions: organisationId && Array.isArray(member?.permissions) ? cleanPermissions(member.permissions) : [],
    deleted: Boolean(profile.deleted_at),
    referralAnswered: Boolean(profile.referral_answered_at),
  };
}

export async function findByUsername(username: string): Promise<AppUser | null> {
  const { data } = await admin()
    .from("profiles")
    .select("*")
    .eq("username", username.trim().toLowerCase())
    .maybeSingle();
  return data ? hydrate(data as ProfileRow) : null;
}

export async function findByEmail(email: string): Promise<AppUser | null> {
  const { data } = await admin()
    .from("profiles")
    .select("*")
    .eq("email_hash", emailHash(email))
    .maybeSingle();
  return data ? hydrate(data as ProfileRow) : null;
}

async function passwordMatches(email: string, password: string): Promise<boolean> {
  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const { error } = await anon.auth.signInWithPassword({ email, password });
  return !error;
}

export class EmailRegisteredError extends Error {
  constructor(public readonly hasRole: boolean) {
    super("An account already uses this email. Log in to continue.");
  }
}

export async function registerAccount(input: {
  role: "client" | "student";
  name: string;
  email: string;
  username: string;
  password?: string;
  organisationName?: string;
  referralSourceId?: string;
  referralDetail?: string;
  origin: string;
}): Promise<{ message: string; devLink?: string }> {
  const email = normaliseEmail(input.email);
  const username = input.username.trim().toLowerCase();
  const existingName = await findByUsername(username);
  const existingEmail = await findByEmail(email);
  // Without a password the person hasn't proven they own the account yet: the page asks them to log in.
  if (existingEmail && !input.password) {
    throw new EmailRegisteredError(existingEmail.roles.includes(input.role));
  }
  if (existingName && existingName.id !== existingEmail?.id) {
    throw new Error("That username is already taken.");
  }
  if (existingEmail) {
    if (existingEmail.roles.includes(input.role)) {
      throw new Error("You already have this registration. Log in.");
    }
    if (!(await passwordMatches(existingEmail.email, input.password!))) {
      throw new Error("That password is wrong for this email.");
    }
    if (existingName && existingName.id !== existingEmail.id) {
      throw new Error("That username is already taken.");
    }
    await admin().from("user_roles").insert({ user_id: existingEmail.id, role: input.role });
    if (input.role === "client") {
      await attachOrganisation(existingEmail.id, input.organisationName?.trim() || `${input.name}'s organisation`);
    }
    await sendMail({
      to: existingEmail.email,
      ...roleAddedEmail({ role: input.role, username: existingEmail.username, origin: input.origin }),
    });
    return { message: "That role has been added. Log in with your existing username." };
  }

  const created = await admin().auth.admin.createUser({
    email,
    password: randomPassword(),
    email_confirm: false,
  });
  if (created.error || !created.data.user) {
    throw new Error(created.error?.message ?? "Could not create the account");
  }
  const userId = created.data.user.id;
  await admin().from("profiles").insert({
    id: userId,
    username,
    name_ciphertext: encryptString(input.name.trim()),
    email_ciphertext: encryptString(email),
    email_hash: emailHash(email),
    email_confirmed: false,
  });
  await admin().from("user_roles").insert({ user_id: userId, role: input.role });
  if (input.role === "client") {
    await attachOrganisation(userId, input.organisationName?.trim() || `${input.name}'s organisation`);
  }
  if (input.referralSourceId) {
    const { recordReferral } = await import("./referrals");
    // An answer that is no longer offered just means they're asked again after logging in.
    await recordReferral(userId, { sourceId: input.referralSourceId, detail: input.referralDetail }).catch(() => undefined);
  }
  const devLink = await sendSetPassword(email, input.name.trim(), input.origin, "register", { username });
  return {
    message: "Check your email for a link to create your password and verify your email address.",
    devLink,
  };
}

export async function sendSetPassword(
  email: string,
  name: string,
  origin: string,
  reason: SetPasswordReason,
  extras: { organisation?: string; username?: string; roles?: Role[] } = {},
): Promise<string | undefined> {
  const link = await admin().auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: `${origin}/set-password` },
  });
  if (link.error || !link.data.properties?.hashed_token) {
    throw new Error(link.error?.message ?? "Could not create a password link");
  }
  const url = `${origin}/set-password?token_hash=${link.data.properties.hashed_token}&type=recovery`;
  await sendMail({ to: email, ...setPasswordEmail({ name, url, reason, origin, ...extras }) });
  if (!process.env.RESEND_API_KEY && process.env.NODE_ENV !== "production") return url;
  return undefined;
}

export async function requestPasswordEmail(identifier: string, origin: string): Promise<void> {
  const user = identifier.includes("@")
    ? await findByEmail(identifier)
    : await findByUsername(identifier);
  if (!user) return;
  await sendSetPassword(user.email, user.name, origin, "reset", { username: user.username });
}

export async function confirmPassword(input: {
  tokenHash: string;
  password: string;
  origin?: string;
}): Promise<AppUser> {
  const anon = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL as string,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
  const verified = await anon.auth.verifyOtp({
    token_hash: input.tokenHash,
    type: "recovery",
  });
  if (verified.error || !verified.data.user) {
    throw new Error("This password link is invalid or has expired.");
  }
  const updated = await admin().auth.admin.updateUserById(verified.data.user.id, {
    password: input.password,
    email_confirm: true,
  });
  if (updated.error) throw new Error(updated.error.message);
  await admin().from("profiles").update({ email_confirmed: true }).eq("id", verified.data.user.id);
  // The password is already saved. A failed confirmation email must not show the person an error.
  await sendMail({ to: verified.data.user.email ?? "", ...passwordSetEmail(input.origin) }).catch((error) =>
    console.error("Password-set confirmation email failed", error),
  );
  const user = await loadUser(verified.data.user.id);
  if (!user) throw new Error("Account not found after the password was set");
  return user;
}

async function attachOrganisation(userId: string, name: string): Promise<void> {
  const { data: existing } = await admin()
    .from("organisation_members")
    .select("organisation_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (existing) throw new Error("This account already administers an organisation.");
  const { data: org, error } = await admin().from("organisations").insert({ name }).select("id").single();
  if (error || !org) throw new Error(error?.message ?? "Could not create the organisation");
  // Whoever sets the organisation up can do everything, including managing other admins.
  await admin().from("organisation_members").insert({
    user_id: userId,
    organisation_id: org.id,
    permissions: [...ORG_PERMISSIONS],
  });
}

/**
 * An admin invites someone with one or more roles. A new person gets an account and a
 * set-password email; someone who already has an account gets the missing roles and an
 * email saying so. The Organisation role also creates their organisation.
 */
export async function inviteUser(
  input: { name: string; email: string; roles: Role[]; organisationName?: string },
  origin: string,
): Promise<{ message: string }> {
  const email = normaliseEmail(input.email);
  const name = input.name.trim();
  const roles = (["admin", "client", "student"] as Role[]).filter((role) => input.roles.includes(role));
  if (!name) throw new Error("Add the person's name.");
  if (roles.length === 0) throw new Error("Choose at least one role.");
  const organisation = input.organisationName?.trim() || `${name}'s organisation`;

  const existing = await findByEmail(email);
  if (existing) {
    const added = roles.filter((role) => !existing.roles.includes(role));
    if (added.length === 0) throw new Error(`${existing.name} already has ${roles.length > 1 ? "these roles" : "this role"}.`);
    if (added.includes("client") && !existing.organisationId) await attachOrganisation(existing.id, organisation);
    const { error } = await admin().from("user_roles").insert(added.map((role) => ({ user_id: existing.id, role })));
    if (error) throw new Error(error.message);
    await sendMail({
      to: existing.email,
      ...rolesAddedEmail({ roles: added, username: existing.username, organisation: added.includes("client") && !existing.organisationId ? organisation : undefined, origin }),
    });
    return { message: `${existing.name} already had an account. The new ${added.length > 1 ? "roles were" : "role was"} added and they were emailed.` };
  }

  const created = await admin().auth.admin.createUser({
    email,
    password: randomPassword(),
    email_confirm: false,
  });
  if (created.error || !created.data.user) throw new Error(created.error?.message ?? "Could not create the account");
  const userId = created.data.user.id;
  const username = `${email.split("@")[0].replace(/[^a-z0-9._-]/g, "") || "user"}${userId.slice(0, 4)}`;
  const { error: profileError } = await admin().from("profiles").insert({
    id: userId,
    username,
    name_ciphertext: encryptString(name),
    email_ciphertext: encryptString(email),
    email_hash: emailHash(email),
    email_confirmed: false,
  });
  if (profileError) throw new Error(profileError.message);
  await admin().from("user_roles").insert(roles.map((role) => ({ user_id: userId, role })));
  if (roles.includes("client")) await attachOrganisation(userId, organisation);
  await sendSetPassword(email, name, origin, "invite", { username, roles, organisation: roles.includes("client") ? organisation : undefined });
  return { message: `Invitation sent to ${email}.` };
}

export { attachOrganisation };

/** Throws unless the person is an organisation admin with this permission. */
export function assertOrgPermission(user: AppUser, permission: OrgPermission): void {
  if (!user.roles.includes("client") || !user.organisationId) throw new Error("Organisation portal only");
  if (!user.orgPermissions.includes(permission)) {
    throw new Error(`You don't have the "${orgPermissionInfo[permission].label}" permission. Ask an organisation admin with Organisation settings to turn it on.`);
  }
}
