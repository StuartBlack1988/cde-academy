import { createClient } from "@supabase/supabase-js";
import { emailHash, encryptString, normaliseEmail } from "../lib/crypto.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = process.env.ADMIN_EMAIL;
const username = process.env.ADMIN_USERNAME;
const password = process.env.ADMIN_PASSWORD;
const name = process.env.ADMIN_NAME ?? "CDE Admin";

if (!url || !key || !email || !username || !password) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, ADMIN_EMAIL, ADMIN_USERNAME, ADMIN_PASSWORD");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });
const created = await supabase.auth.admin.createUser({
  email: normaliseEmail(email),
  password,
  email_confirm: true,
});
if (created.error || !created.data.user) {
  console.error(created.error?.message ?? "Could not create the auth user");
  process.exit(1);
}
const userId = created.data.user.id;
const { error } = await supabase.from("profiles").insert({
  id: userId,
  username: username.trim().toLowerCase(),
  name_ciphertext: encryptString(name),
  email_ciphertext: encryptString(normaliseEmail(email)),
  email_hash: emailHash(email),
  email_confirmed: true,
});
if (error) {
  console.error(error.message);
  process.exit(1);
}
await supabase.from("user_roles").insert({ user_id: userId, role: "admin" });
console.log(`Admin ${username} created`);
