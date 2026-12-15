import assert from "node:assert/strict";
import { createCipheriv, randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, it } from "node:test";
import { decryptString, emailHash, encryptString, hashToken, isVersionedCiphertext, keyVersionOf, resetKeyCache } from "../lib/crypto.ts";

const KEY_A = randomBytes(32).toString("base64");
const KEY_B = randomBytes(32).toString("base64");
const saved = { ...process.env };

function setKeys(env: Record<string, string | undefined>) {
  for (const name of ["FIELD_ENCRYPTION_KEY", "FIELD_ENCRYPTION_KEY_VERSION", "FIELD_ENCRYPTION_KEY_V1", "FIELD_HASH_KEY"]) delete process.env[name];
  Object.assign(process.env, env);
  resetKeyCache();
}

/** A value as stored before versioning: base64 of iv, tag and ciphertext, no prefix. */
function legacyEncrypt(plain: string, rawKey: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(rawKey, "base64"), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

describe("field encryption keys", () => {
  beforeEach(() => setKeys({ FIELD_ENCRYPTION_KEY: KEY_A }));
  afterEach(() => {
    process.env = { ...saved };
    resetKeyCache();
  });

  it("prefixes new values with the key version and reads them back", () => {
    const stored = encryptString("Thandi Mokoena");
    assert.match(stored, /^v1:/);
    assert.equal(isVersionedCiphertext(stored), true);
    assert.equal(decryptString(stored), "Thandi Mokoena");
  });

  it("still reads values stored before versioning", () => {
    const legacy = legacyEncrypt("old@example.com", KEY_A);
    assert.equal(keyVersionOf(legacy), 1);
    assert.equal(isVersionedCiphertext(legacy), false);
    assert.equal(decryptString(legacy), "old@example.com");
  });

  it("reads values from the previous key after a rotation, and writes with the new one", () => {
    const before = encryptString("before rotation");
    const hashBefore = emailHash("Person@Example.com");
    setKeys({ FIELD_ENCRYPTION_KEY: KEY_B, FIELD_ENCRYPTION_KEY_VERSION: "2", FIELD_ENCRYPTION_KEY_V1: KEY_A, FIELD_HASH_KEY: KEY_A });
    assert.equal(decryptString(before), "before rotation");
    const after = encryptString("after rotation");
    assert.match(after, /^v2:/);
    assert.equal(decryptString(after), "after rotation");
    // Lookup hashes don't change, so emails and tokens are still found.
    assert.equal(emailHash("person@example.com"), hashBefore);
  });

  it("refuses a value whose key is missing", () => {
    const before = encryptString("x");
    setKeys({ FIELD_ENCRYPTION_KEY: KEY_B, FIELD_ENCRYPTION_KEY_VERSION: "2" });
    assert.throws(() => decryptString(before), /FIELD_ENCRYPTION_KEY_V1 is not set/);
  });

  it("keeps hashes stable and keyed", () => {
    const withA = hashToken("abc");
    assert.equal(hashToken("abc"), withA);
    setKeys({ FIELD_ENCRYPTION_KEY: KEY_B });
    assert.notEqual(hashToken("abc"), withA);
  });
});
