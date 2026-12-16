import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  scryptSync,
} from "crypto";

// Field encryption (AES-256-GCM) with versioned keys, so the key can be rotated (POPIA s 19):
//   FIELD_ENCRYPTION_KEY           the current key; new values are encrypted with it
//   FIELD_ENCRYPTION_KEY_VERSION   its version number (default 1)
//   FIELD_ENCRYPTION_KEY_V<n>      an older key, kept while values encrypted with it remain
// A value is stored as "v<n>:<base64>". Values from before versioning have no prefix and are v1.
// scripts/rotate-field-key.ts re-encrypts every value with the current key.
//
// Lookup hashes (emailHash, hashToken) use FIELD_HASH_KEY, or FIELD_ENCRYPTION_KEY when it isn't
// set. Rotating the encryption key must not change them: set FIELD_HASH_KEY to the old key first.

const keys = new Map<number, Buffer>();
let cachedHashKey: Buffer | null = null;

function deriveKey(raw: string): Buffer {
  const decoded = Buffer.from(raw, "base64");
  return decoded.length === 32 ? decoded : scryptSync(raw, "cde-academy", 32);
}

export function currentKeyVersion(): number {
  const version = Number(process.env.FIELD_ENCRYPTION_KEY_VERSION ?? "1");
  if (!Number.isInteger(version) || version < 1) throw new Error("FIELD_ENCRYPTION_KEY_VERSION must be a whole number from 1");
  return version;
}

function keyFor(version: number): Buffer {
  const cached = keys.get(version);
  if (cached) return cached;
  const raw = version === currentKeyVersion() ? process.env.FIELD_ENCRYPTION_KEY : process.env[`FIELD_ENCRYPTION_KEY_V${version}`];
  if (!raw) {
    throw new Error(version === currentKeyVersion() ? "FIELD_ENCRYPTION_KEY is not set" : `FIELD_ENCRYPTION_KEY_V${version} is not set`);
  }
  const key = deriveKey(raw);
  keys.set(version, key);
  return key;
}

function hashKey(): Buffer {
  if (cachedHashKey) return cachedHashKey;
  const raw = process.env.FIELD_HASH_KEY || process.env.FIELD_ENCRYPTION_KEY;
  if (!raw) throw new Error("FIELD_ENCRYPTION_KEY is not set");
  cachedHashKey = deriveKey(raw);
  return cachedHashKey;
}

/** Forgets loaded keys, for tests that change the environment. */
export function resetKeyCache(): void {
  keys.clear();
  cachedHashKey = null;
}

const VERSIONED = /^v(\d+):/;

/** The key version a stored value was encrypted with (1 for values from before versioning). */
export function keyVersionOf(payload: string): number {
  const match = VERSIONED.exec(payload);
  return match ? Number(match[1]) : 1;
}

/** Whether a stored value looks encrypted by encryptString (a version prefix), as opposed to legacy plaintext. */
export function isVersionedCiphertext(value: string): boolean {
  return VERSIONED.test(value);
}

export function encryptString(plain: string): string {
  const version = currentKeyVersion();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(version), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v${version}:${Buffer.concat([iv, tag, ciphertext]).toString("base64")}`;
}

export function decryptString(payload: string): string {
  const match = VERSIONED.exec(payload);
  const version = match ? Number(match[1]) : 1;
  const buf = Buffer.from(match ? payload.slice(match[0].length) : payload, "base64");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ciphertext = buf.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", keyFor(version), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

export function emailHash(email: string): string {
  return createHmac("sha256", hashKey())
    .update(normaliseEmail(email))
    .digest("hex");
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** A key for signing values the site hands out and reads back (the guest cart cookie), separate per purpose. */
export function signingKey(purpose: string): string {
  return createHmac("sha256", hashKey()).update(`signing:${purpose}`).digest("hex");
}

export function hashToken(token: string): string {
  return createHmac("sha256", hashKey()).update(token).digest("hex");
}

export function randomToken(): string {
  return randomBytes(32).toString("base64url");
}

export function randomPassword(): string {
  return randomBytes(24).toString("base64url");
}
