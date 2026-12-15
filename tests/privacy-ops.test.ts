import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { forLog, redact } from "../lib/redact.ts";
import { RETENTION, retentionCutoffs } from "../lib/retention.ts";

describe("log redaction", () => {
  it("masks email addresses but keeps the domain", () => {
    assert.equal(redact("A user with jane.doe@clinic.co.za exists"), "A user with j***@clinic.co.za exists");
    assert.equal(redact("a@b.co and x.y+z@mail.example.org"), "a***@b.co and x***@mail.example.org");
    assert.equal(redact("no address here"), "no address here");
  });

  it("logs an error's message, redacted", () => {
    assert.equal(forLog(new Error("failed for sam@example.com")), "failed for s***@example.com");
    assert.equal(forLog({ message: "x" }), '{"message":"x"}');
  });
});

describe("retention schedule", () => {
  it("gives a cutoff the right number of days back for every rule", () => {
    const now = new Date("2026-12-15T00:00:00Z");
    const cutoffs = retentionCutoffs(now);
    for (const [key, days] of Object.entries(RETENTION)) {
      const back = (now.getTime() - new Date(cutoffs[key as keyof typeof RETENTION]).getTime()) / 86_400_000;
      assert.equal(back, days, key);
    }
  });

  it("keeps financial audit records five years", () => {
    assert.equal(RETENTION.auditDays, 5 * 365);
  });
});
