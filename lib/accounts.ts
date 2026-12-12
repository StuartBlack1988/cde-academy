import { createClient } from "@supabase/supabase-js";
import { admin } from "./db";
import {
  decryptString,
  emailHash,
  encryptString,
  normaliseEmail,
  randomPassword,
} from "./crypto";
import { adminAccessEmail, passwordSetEmail, roleAddedEmail, setPasswordEmail, type SetPasswordReason } from "./emails";
import { sendMail } from "./mailer";

export type Role = "admin" | "client" | "student";

export type AppUser = {
  id: string;
  username: string;
  name: string;
  email: string;
  emailConfirmed: boolean;
  roles: Role[];
  organisationId: string | null;
};

type ProfileRow = {
  id: string;
  username: string;
  name_ciphertext: string;
  email_ciphertext: string;
  email_hash: string;
  email_confirmed: boolean;
};

export async function loadUser(id: string): Promise<AppUser | null> {
  const [{ data: profile }, { data: roles }, { data: member }] = await Promise.all([
    admin().from("profiles").select("*").eq("id", id).maybeSingle(),
    admin().from("user_roles").select("role").eq("user_id", id),
    admin().from("organisation_members").select("organisation_id").eq("user_id", id).maybeSingle(),
  ]);
  if (!profile) return null;
  return toAppUser(profile as ProfileRow, roles ?? [], (member?.organisation_id as string | undefined) ?? null);
}

/** Loads many users in three queries, in the order of `ids`, skipping any without a profile. */
export async function loadUsers(ids: string[]): Promise<AppUser[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const [{ data: profiles }, { data: roles }, { data: members }] = await Promise.all([
    admin().from("profiles").select("*").in("id", unique),
    admin().from("user_roles").select("user_id, role").in("user_id", unique),
    admin().from("organisation_members").select("user_id, organisation_id").in("user_id", unique),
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
        ((members ?? []).find((row) => row.user_id === id)?.organisation_id as string | undefined) ?? null,
      ),
    );
  }
  return users;
}

async function hydrate(profile: ProfileRow): Promise<AppUser> {
  const [{ data: roles }, { data: member }] = await Promise.all([
    admin().from("user_roles").select("role").eq("user_id", profile.id),
    admin().from("organisation_members").select("organisation_id").eq("user_id", profile.id).maybeSingle(),
  ]);
  return toAppUser(profile, roles ?? [], (member?.organisation_id as string | undefined) ?? null);
}

function toAppUser(profile: ProfileRow, roles: { role: unknown }[], organisationId: string | null): AppUser {
  return {
    id: profile.id,
    username: profile.username,
    name: decryptString(profile.name_ciphertext),
    email: decryptString(profile.email_ciphertext),
    emailConfirmed: profile.email_confirmed,
    roles: roles.map((row) => row.role as Role),
    organisationId,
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
  extras: { organisation?: string; username?: string } = {},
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
  await admin().from("organisation_members").insert({
    user_id: userId,
    organisation_id: org.id,
  });
}

export async function inviteAdmin(emailAddress: string, name: string, origin: string): Promise<void> {
  const email = normaliseEmail(emailAddress);
  const existing = await findByEmail(email);
  if (existing) {
    if (!existing.roles.includes("admin")) {
      await admin().from("user_roles").insert({ user_id: existing.id, role: "admin" });
    }
    await sendMail({ to: existing.email, ...adminAccessEmail(origin) });
    return;
  }
  const created = await admin().auth.admin.createUser({
    email,
    password: randomPassword(),
    email_confirm: false,
  });
  if (created.error || !created.data.user) throw new Error(created.error?.message ?? "Could not invite the admin");
  const username = `${email.split("@")[0].replace(/[^a-z0-9._-]/g, "") || "admin"}${created.data.user.id.slice(0, 4)}`;
  await admin().from("profiles").insert({
    id: created.data.user.id,
    username,
    name_ciphertext: encryptString(name.trim()),
    email_ciphertext: encryptString(email),
    email_hash: emailHash(email),
    email_confirmed: false,
  });
  await admin().from("user_roles").insert({ user_id: created.data.user.id, role: "admin" });
  await sendSetPassword(email, name.trim(), origin, "admin-invite", { username });
}

export { attachOrganisation };
