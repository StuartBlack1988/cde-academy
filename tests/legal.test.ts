import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { acceptanceColumns, legalAccepted, PRIVACY_VERSION, TERMS_VERSION } from "../lib/legal.ts";

describe("legal acceptance", () => {
  it("needs both current versions", () => {
    assert.equal(legalAccepted({ termsVersion: TERMS_VERSION, privacyVersion: PRIVACY_VERSION }), true);
    assert.equal(legalAccepted({ termsVersion: TERMS_VERSION, privacyVersion: null }), false);
    assert.equal(legalAccepted({ termsVersion: null, privacyVersion: PRIVACY_VERSION }), false);
    assert.equal(legalAccepted({ termsVersion: "2000-01-01", privacyVersion: PRIVACY_VERSION }), false);
    assert.equal(legalAccepted({ termsVersion: undefined, privacyVersion: undefined }), false);
  });

  it("records the current versions at one time", () => {
    const now = new Date("2026-12-15T10:00:00Z");
    assert.deepEqual(acceptanceColumns(now), {
      terms_version: TERMS_VERSION,
      terms_accepted_at: now.toISOString(),
      privacy_version: PRIVACY_VERSION,
      privacy_accepted_at: now.toISOString(),
    });
  });
});
