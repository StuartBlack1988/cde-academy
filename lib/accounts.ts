import { createClient } from "@supabase/supabase-js";
import { admin, logIfFailed, must } from "./db";
import { forLog, internal } from "./errors";
import {
  decryptString,
  emailHash,
  encryptString,
  normaliseEmail,
  randomPassword,
} from "./crypto";
import { alreadyRegisteredEmail, passwordSetEmail, rolesAddedEmail, setPasswordEmail, type SetPasswordReason } from "./emails";
import { sendMail } from "./mailer";
import { acceptanceColumns, legalAccepted } from "./legal";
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
  /** They accepted the current Terms and Privacy notice (lib/legal.ts); if not, the portals ask before anything else. */
  legalAccepted: boolean;
  /**
   * Set by viewer() when the person holds a role that needs two-step sign-in (platform_settings.mfa_roles)
   * but this session hasn't passed it: "enrol" (no authenticator app yet) or "verify" (needs a code).
   * Those roles are left out of `roles`, and listed in `mfaHeld`, until then.
   */
  mfaPending: "enrol" | "verify" | null;
  mfaHeld: Role[];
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
  terms_version?: string | null;
  privacy_version?: string | null;
};

type MemberRow = { organisation_id: unknown; permissions?: unknown };

export const ROLES: Role[] = ["admin", "client", "student"];

/**
 * The roles that need two-step sign-in before they apply (platform_settings.mfa_roles). If the setting
 * can't be read, Admin still needs it: a failed read must not open the Admin portal without a code.
 */
export async function loadMfaRoles(): Promise<Role[]> {
  const { data, error } = await admin().from("platform_settings").select("mfa_roles").eq("id", 1).maybeSingle();
  if (error || !data) return ["admin"];
  return ROLES.filter((role) => data.mfa_roles.includes(role));
}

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
  const rolesOf = new Map<string, { role: unknown }[]>();
  for (const row of roles ?? []) rolesOf.set(row.user_id as string, [...(rolesOf.get(row.user_id as string) ?? []), row]);
  const memberOf = new Map((members ?? []).map((row) => [row.user_id as string, row as MemberRow]));
  const users: AppUser[] = [];
  for (const id of unique) {
    const profile = byId.get(id);
    if (!profile) continue;
    users.push(toAppUser(profile, rolesOf.get(id) ?? [], memberOf.get(id) ?? null));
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
    legalAccepted: legalAccepted({ termsVersion: profile.terms_version, privacyVersion: profile.privacy_version }),
    mfaPending: null,
    mfaHeld: [],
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

/** What the register page shows, whether or not the email already had an account. */
export const REGISTERED_MESSAGE = "Check your email for a link to create your password and verify your email address.";

/**
 * Registers a new account and emails a link to set its password. An email that already has an
 * account gets the same answer, so the page never reveals which emails are registered; the
 * owner is emailed what to do instead (log in, or set the password they never set).
 */
export async function registerAccount(input: {
  role: "client" | "student";
  name: string;
  email: string;
  username: string;
  organisationName?: string;
  referralSourceId?: string;
  referralDetail?: string;
  /** Both boxes on the form were ticked. Checked before anything else, for new and existing emails alike. */
  acceptedTerms: boolean;
  acceptedPrivacy: boolean;
  origin: string;
}): Promise<{ message: string; devLink?: string }> {
  assertLegalTicked(input);
  const email = normaliseEmail(input.email);
  const username = input.username.trim().toLowerCase();
  // Checked before the email, and for every email alike, so a taken username can't be used to
  // test whether an email is registered.
  if (await findByUsername(username)) {
    throw new Error("That username is already taken. If it's yours, log in instead.");
  }
  const existing = await findByEmail(email);
  if (existing) {
    if (!existing.emailConfirmed) {
      // Registered before but never set a password: send that link again.
      const devLink = await sendSetPassword(existing.email, existing.name, input.origin, "register", { username: existing.username });
      return { message: REGISTERED_MESSAGE, devLink };
    }
    await sendMail({
      to: existing.email,
      ...alreadyRegisteredEmail({
        role: input.role,
        username: existing.username,
        hasRole: existing.roles.includes(input.role),
        origin: input.origin,
      }),
    });
    return { message: REGISTERED_MESSAGE, devLink: devOnlyLink(`${input.origin}/login`) };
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
  await createProfile(userId, { username, name: input.name.trim(), email, acceptedLegal: true }, [input.role]);
  if (input.role === "client") {
    await attachOrganisation(userId, input.organisationName?.trim() || `${input.name}'s organisation`);
  }
  if (input.referralSourceId) {
    const { recordReferral } = await import("./referrals");
    // An answer that is no longer offered just means they're asked again after logging in.
    await recordReferral(userId, { sourceId: input.referralSourceId, detail: input.referralDetail }).catch(() => undefined);
  }
  const devLink = await sendSetPassword(email, input.name.trim(), input.origin, "register", { username });
  return { message: REGISTERED_MESSAGE, devLink };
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
    throw internal(link.error, "Could not create a password link");
  }
  const url = `${origin}/set-password?token_hash=${link.data.properties.hashed_token}&type=recovery`;
  await sendMail({ to: email, ...setPasswordEmail({ name, url, reason, origin, ...extras }) });
  return devOnlyLink(url);
}

/** In development with no email service, the register page shows the link the email would carry. */
function devOnlyLink(url: string): string | undefined {
  return !process.env.RESEND_API_KEY && process.env.NODE_ENV !== "production" ? url : undefined;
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
  await must(
    admin().from("profiles").update({ email_confirmed: true }).eq("id", verified.data.user.id),
    "Your password was saved, but confirming your email failed. Use Forgot password to get a new link.",
  );
  // The password is already saved. A failed confirmation email must not show the person an error.
  await sendMail({ to: verified.data.user.email ?? "", ...passwordSetEmail(input.origin) }).catch((error) =>
    console.error("Password-set confirmation email failed", forLog(error)),
  );
  const user = await loadUser(verified.data.user.id);
  if (!user) throw new Error("Account not found after the password was set");
  return user;
}

/**
 * Saves the profile and roles of a sign-in account that was just created. If either fails, the
 * sign-in account is deleted again, so no half-made account is left that blocks the email.
 */
export async function createProfile(
  userId: string,
  person: { username: string; name: string; email: string; emailConfirmed?: boolean; acceptedLegal?: boolean },
  roles: Role[],
): Promise<void> {
  try {
    const { error } = await admin().from("profiles").insert({
      id: userId,
      username: person.username,
      name_ciphertext: encryptString(person.name),
      email_ciphertext: encryptString(person.email),
      email_hash: emailHash(person.email),
      email_confirmed: person.emailConfirmed ?? false,
      ...(person.acceptedLegal ? acceptanceColumns() : {}),
    });
    if (error?.code === "23505" && error.message.includes("username")) throw new Error("That username is taken. Choose another.");
    if (error) throw internal(error, "Could not create the account");
    if (roles.length > 0) {
      await must(admin().from("user_roles").insert(roles.map((role) => ({ user_id: userId, role }))), "Could not create the account");
    }
  } catch (error) {
    // Deleting the auth user also removes the profile and roles (on delete cascade).
    const removed = await admin().auth.admin.deleteUser(userId);
    if (removed.error) console.error(`Could not remove half-made account ${userId}: ${removed.error.message}`);
    throw error;
  }
}

async function attachOrganisation(userId: string, name: string): Promise<void> {
  const { data: existing } = await admin()
    .from("organisation_members")
    .select("organisation_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (existing) throw new Error("This account already administers an organisation.");
  const { data: org, error } = await admin().from("organisations").insert({ name }).select("id").single();
  if (error || !org) throw internal(error, "Could not create the organisation");
  // Whoever sets the organisation up can do everything, including managing other admins.
  const { error: memberError } = await admin().from("organisation_members").insert({
    user_id: userId,
    organisation_id: org.id,
    permissions: [...ORG_PERMISSIONS],
  });
  if (memberError) {
    await logIfFailed(admin().from("organisations").delete().eq("id", org.id), `Removing unused organisation ${org.id}`);
    throw internal(memberError, "Could not create the organisation");
  }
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
    if (error) throw internal(error);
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
  await createProfile(userId, { username, name, email }, roles);
  if (roles.includes("client")) await attachOrganisation(userId, organisation);
  await sendSetPassword(email, name, origin, "invite", { username, roles, organisation: roles.includes("client") ? organisation : undefined });
  return { message: `Invitation sent to ${email}.` };
}

export { attachOrganisation };

/** Throws unless both the Terms and the Privacy boxes were ticked. */
export function assertLegalTicked(input: { acceptedTerms?: boolean; acceptedPrivacy?: boolean }): void {
  if (!input.acceptedTerms) throw new Error("Tick the box to accept the Terms.");
  if (!input.acceptedPrivacy) throw new Error("Tick the box to accept the Privacy notice.");
}

/** Records that the person accepted the current Terms and Privacy notice. */
export async function recordLegalAcceptance(userId: string): Promise<void> {
  const columns = acceptanceColumns();
  await must(admin().from("profiles").update(columns).eq("id", userId), "Could not save your acceptance. Try again.");
  await logIfFailed(
    admin().from("audit_log").insert({ actor_id: userId, action: "legal_accepted", detail: { termsVersion: columns.terms_version, privacyVersion: columns.privacy_version } }),
    "Audit log",
  );
}

/** Throws unless the person is an organisation admin with this permission. */
export function assertOrgPermission(user: AppUser, permission: OrgPermission): void {
  if (!user.roles.includes("client") || !user.organisationId) throw new Error("Organisation portal only");
  if (!user.orgPermissions.includes(permission)) {
    throw new Error(`You don't have the "${orgPermissionInfo[permission].label}" permission. Ask an organisation admin with Organisation settings to turn it on.`);
  }
}
