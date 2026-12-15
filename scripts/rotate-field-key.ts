// Re-encrypts every encrypted column with the current FIELD_ENCRYPTION_KEY (POPIA audit L3).
//
// To rotate the key:
//   1. Set FIELD_HASH_KEY to the current key, so email lookups and token hashes keep working.
//   2. Move the current key to FIELD_ENCRYPTION_KEY_V<n> (its version, 1 if never rotated).
//   3. Set FIELD_ENCRYPTION_KEY to a new key (openssl rand -base64 32) and
//      FIELD_ENCRYPTION_KEY_VERSION to n + 1. Do this in Vercel too, and redeploy.
//   4. Run: node --experimental-strip-types scripts/rotate-field-key.ts
//   5. When it reports nothing left on the old version, remove FIELD_ENCRYPTION_KEY_V<n>.
//
// Safe to run again: values already on the current version are skipped. It also encrypts
// referral answers saved as plain text before they were encrypted.
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.

import { createClient } from "@supabase/supabase-js";
import { currentKeyVersion, decryptString, encryptString, isVersionedCiphertext, keyVersionOf } from "../lib/crypto.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key || !process.env.FIELD_ENCRYPTION_KEY) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and FIELD_ENCRYPTION_KEY");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

/** Every encrypted column. Keep in step with the schema when one is added. */
const COLUMNS: Record<string, string[]> = {
  profiles: ["name_ciphertext", "email_ciphertext", "pending_email_ciphertext", "hpcsa_number_ciphertext", "nursing_number_ciphertext", "referral_detail_ciphertext"],
  seat_assignments: ["name_ciphertext", "email_ciphertext"],
  organisations: ["billing_email_ciphertext"],
  lms_drift: ["name_ciphertext"],
  platform_settings: ["notification_email_ciphertext"],
  xero_connections: ["access_token_ciphertext", "refresh_token_ciphertext"],
  course_feedback: ["course_comment_ciphertext", "academy_comment_ciphertext", "testimonial_ciphertext"],
};
/** Columns that may still hold plain text from before they were encrypted. */
const MAY_BE_PLAIN = new Set(["profiles.referral_detail_ciphertext"]);

const current = currentKeyVersion();
const PAGE = 500;
let changed = 0;
let failed = 0;

for (const [table, columns] of Object.entries(COLUMNS)) {
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from(table).select(["id", ...columns].join(", ")).order("id").range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    const rows = (data ?? []) as unknown as Record<string, string | null>[];
    for (const row of rows) {
      const update: Record<string, string> = {};
      for (const column of columns) {
        const value = row[column];
        if (!value) continue;
        const plain = MAY_BE_PLAIN.has(`${table}.${column}`) && !isVersionedCiphertext(value);
        if (!plain && keyVersionOf(value) === current) continue;
        try {
          update[column] = encryptString(plain ? value : decryptString(value));
        } catch (cause) {
          failed += 1;
          console.error(`${table} ${row.id} ${column}: could not decrypt (${(cause as Error).message})`);
        }
      }
      if (Object.keys(update).length === 0) continue;
      const { error: writeError } = await db.from(table).update(update).eq("id", row.id);
      if (writeError) throw new Error(`${table} ${row.id}: ${writeError.message}`);
      changed += Object.keys(update).length;
    }
    if (rows.length < PAGE) break;
  }
}

console.log(`Re-encrypted ${changed} values with key version ${current}.${failed ? ` ${failed} could not be read: keep the old key until they are fixed.` : " Nothing is left on an older key."}`);
if (failed) process.exit(1);
