// Creates dummy accounts for every role mix, for testing a deployed site.
// Safe to run again: existing accounts are kept and missing roles or
// organisations are added. Each run writes fresh set-password links to
// test-account-links.md (git-ignored); nobody's password is set here.
//
// Needs NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and the same
// FIELD_ENCRYPTION_KEY the site uses. SITE_URL (optional) makes the links absolute.
// TEST_EMAIL (optional, e.g. you@yourdomain) gives each account a plus-alias of
// that inbox (you+test-admin@yourdomain) so its emails reach you. Without it,
// accounts use @example.com, which no inbox receives. Running again with a
// different TEST_EMAIL moves existing accounts to the new addresses.

import { writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { emailHash, encryptString, normaliseEmail, randomPassword } from "../lib/crypto.ts";
import { refuseIfLive } from "./live-guard.ts";

type Role = "admin" | "client" | "student";
type TestAccount = { username: string; name: string; roles: Role[]; organisation?: string };

const testEmail = process.env.TEST_EMAIL?.trim();
if (testEmail && !/^[^@\s+]+@[^@\s]+\.[^@\s]+$/.test(testEmail)) {
  console.error("TEST_EMAIL must be a plain address like you@yourdomain (no + part)");
  process.exit(1);
}

function emailFor(username: string): string {
  if (!testEmail) return normaliseEmail(`${username}@example.com`);
  const [local, domain] = testEmail.split("@");
  return normaliseEmail(`${local}+${username}@${domain}`);
}

const ACCOUNTS: TestAccount[] = [
  { username: "test-admin", name: "Test Admin", roles: ["admin"] },
  { username: "test-client", name: "Test Client", roles: ["client"], organisation: "Test Clinic A" },
  { username: "test-client-2", name: "Test Client Two", roles: ["client"], organisation: "Test Clinic A" },
  { username: "test-student", name: "Test Student", roles: ["student"] },
  { username: "test-client-student", name: "Test Client Student", roles: ["client", "student"], organisation: "Test Clinic B" },
  { username: "test-admin-student", name: "Test Admin Student", roles: ["admin", "student"] },
  { username: "test-admin-client", name: "Test Admin Client", roles: ["admin", "client"], organisation: "Test Clinic C" },
  { username: "test-all-roles", name: "Test All Roles", roles: ["admin", "client", "student"], organisation: "Test Clinic D" },
];

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const site = (process.env.SITE_URL ?? "").replace(/\/$/, "");
if (!url || !key || !process.env.FIELD_ENCRYPTION_KEY) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and FIELD_ENCRYPTION_KEY");
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
await refuseIfLive(db);

function check<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

async function ensureUser(
  account: TestAccount,
): Promise<{ id: string; email: string; status: "created" | "moved" | "exists" }> {
  const email = emailFor(account.username);
  const existing = check(
    await db.from("profiles").select("id, email_hash").eq("username", account.username).maybeSingle(),
    `find ${account.username}`,
  );
  if (existing) {
    const id = existing.id as string;
    if (existing.email_hash === emailHash(email)) return { id, email, status: "exists" };
    // Move the account to the new address. The password and roles stay as they are.
    const moved = await db.auth.admin.updateUserById(id, { email, email_confirm: true });
    if (moved.error) throw new Error(`move ${account.username}: ${moved.error.message}`);
    check(
      await db
        .from("profiles")
        .update({ email_ciphertext: encryptString(email), email_hash: emailHash(email) })
        .eq("id", id),
      `profile email for ${account.username}`,
    );
    return { id, email, status: "moved" };
  }

  // A random password nobody knows. The person testing sets their own through the link.
  const created = await db.auth.admin.createUser({ email, password: randomPassword(), email_confirm: true });
  if (created.error || !created.data.user) throw new Error(`create ${account.username}: ${created.error?.message}`);
  const id = created.data.user.id;
  check(
    await db.from("profiles").insert({
      id,
      username: account.username,
      name_ciphertext: encryptString(account.name),
      email_ciphertext: encryptString(email),
      email_hash: emailHash(email),
      email_confirmed: false,
    }),
    `profile for ${account.username}`,
  );
  return { id, email, status: "created" };
}

const organisations = new Map<string, string>();

async function ensureOrganisation(userId: string, name: string): Promise<void> {
  const member = check(
    await db.from("organisation_members").select("organisation_id").eq("user_id", userId).maybeSingle(),
    "find membership",
  );
  if (member) {
    organisations.set(name, member.organisation_id as string);
    return;
  }
  let orgId = organisations.get(name);
  if (!orgId) {
    const found = check(await db.from("organisations").select("id").eq("name", name).limit(1), `find ${name}`);
    orgId = (found[0]?.id as string | undefined) ??
      (check(await db.from("organisations").insert({ name }).select("id").single(), `create ${name}`).id as string);
    organisations.set(name, orgId);
  }
  check(await db.from("organisation_members").insert({ user_id: userId, organisation_id: orgId }), `join ${name}`);
}

async function setPasswordLink(email: string): Promise<string> {
  const link = await db.auth.admin.generateLink({ type: "recovery", email });
  const token = link.data.properties?.hashed_token;
  if (link.error || !token) throw new Error(`link for ${email}: ${link.error?.message}`);
  return `${site}/set-password?token_hash=${token}&type=recovery`;
}

const lines = [
  "# Test account links",
  "",
  "Open each link, set a password, then log in with the username. Links expire (Supabase default: 1 hour);",
  "run the script again for fresh ones.",
  site ? "" : "Prefix each link with your site's address, e.g. https://your-site.vercel.app.",
  "",
  "| Username | Roles | Organisation | Set-password link |",
  "|---|---|---|---|",
];

for (const account of ACCOUNTS) {
  const user = await ensureUser(account);
  for (const role of account.roles) {
    check(
      await db.from("user_roles").upsert({ user_id: user.id, role }, { onConflict: "user_id,role", ignoreDuplicates: true }),
      `role ${role} for ${account.username}`,
    );
  }
  if (account.organisation) await ensureOrganisation(user.id, account.organisation);
  lines.push(
    `| ${account.username} | ${account.roles.join(", ")} | ${account.organisation ?? ""} | ${await setPasswordLink(user.email)} |`,
  );
  console.log(`${user.status.padEnd(7)}  ${account.username} <${user.email}> (${account.roles.join(", ")})`);
}

writeFileSync("test-account-links.md", `${lines.join("\n")}\n`);
console.log("Set-password links written to test-account-links.md");
