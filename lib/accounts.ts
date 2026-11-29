import { createClient } from "@supabase/supabase-js";
import { admin } from "./db";
import {
  decryptString,
  emailHash,
  encryptString,
  normaliseEmail,
  randomPassword,
} from "./crypto";
import { paragraph, sendMail } from "./mailer";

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
  const { data: profile } = await admin().from("profiles").select("*").eq("id", id).maybeSingle();
  if (!profile) return null;
  return hydrate(profile as ProfileRow);
}

async function hydrate(profile: ProfileRow): Promise<AppUser> {
  const { data: roles } = await admin().from("user_roles").select("role").eq("user_id", profile.id);
  const { data: member } = await admin()
    .from("organisation_members")
    .select("organisation_id")
    .eq("user_id", profile.id)
    .maybeSingle();
  return {
    id: profile.id,
    username: profile.username,
    name: decryptString(profile.name_ciphertext),
    email: decryptString(profile.email_ciphertext),
    emailConfirmed: profile.email_confirmed,
    roles: (roles ?? []).map((row) => row.role as Role),
    organisationId: (member?.organisation_id as string | undefined) ?? null,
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
  if (existingName && existingName.id !== existingEmail?.id) {
    throw new Error("That username is already taken.");
  }
  if (existingEmail) {
    if (existingEmail.roles.includes(input.role)) {
      throw new Error("You already have this registration. Log in.");
    }
    if (!input.password || !(await passwordMatches(existingEmail.email, input.password))) {
      throw new Error("Enter the current password for this email to add the role.");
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
      subject: "A role was added to your CDE Academy account",
      html: paragraph(
        `The ${input.role} portal is now on your account. Log in and choose it. Your username is still ${existingEmail.username}.`,
      ),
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
  const devLink = await sendSetPassword(email, input.name.trim(), input.origin, "Set your CDE Academy password");
  return {
    message: "Check your email for a link to set your password. That link also confirms your email.",
    devLink,
  };
}

export async function sendSetPassword(
  email: string,
  name: string,
  origin: string,
  subject: string,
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
  await sendMail({
    to: email,
    subject,
    html: `${paragraph(`Hello ${name},`)}${paragraph(`<a href="${url}">Set your password</a>. The link confirms your email address. After that you can log in.`)}`,
  });
  if (!process.env.RESEND_API_KEY && process.env.NODE_ENV !== "production") return url;
  return undefined;
}

export async function requestPasswordEmail(identifier: string, origin: string): Promise<void> {
  const user = identifier.includes("@")
    ? await findByEmail(identifier)
    : await findByUsername(identifier);
  if (!user) return;
  await sendSetPassword(user.email, user.name, origin, "Set a new CDE Academy password");
}

export async function confirmPassword(input: {
  tokenHash: string;
  password: string;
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
  await sendMail({
    to: verified.data.user.email ?? "",
    subject: "Your CDE Academy password was set",
    html: paragraph("Your password was set. If you did not do this, use Request new password on the login page."),
  });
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
    await sendMail({
      to: existing.email,
      subject: "You can open the CDE Academy admin portal",
      html: paragraph("Your account now has the admin portal. Log in and choose Admin."),
    });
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
  await sendSetPassword(email, name.trim(), origin, "Set your CDE Academy admin password");
}

export { attachOrganisation };
