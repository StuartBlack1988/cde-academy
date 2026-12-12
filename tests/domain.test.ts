import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addMonths, decideAccess, enrolmentBlock, enrolledMessage, nextAccessEnd } from "../lib/access.ts";
import { partialAmount, readSentRefunds, refundSplits, refundTotal, remainingRefunds } from "../lib/refund-math.ts";
import { payfastSignature } from "../lib/payfast.ts";

describe("access windows", () => {
  it("adds months onto a running enrolment", () => {
    const now = new Date("2026-01-15T00:00:00Z");
    const end = new Date("2026-04-01T00:00:00Z");
    const next = nextAccessEnd(end, 2, now);
    assert.equal(next.toISOString(), addMonths(end, 2).toISOString());
  });

  it("restarts a lapsed enrolment from today", () => {
    const now = new Date("2026-06-01T00:00:00Z");
    const end = new Date("2026-03-01T00:00:00Z");
    assert.equal(nextAccessEnd(end, 1, now).toISOString(), addMonths(now, 1).toISOString());
  });

  it("revokes immediately when the course is complete, even with time left", () => {
    const decision = decideAccess(
      {
        lmsAccess: "open",
        revokeReason: null,
        completedAt: new Date("2026-02-01T00:00:00Z"),
        accessEndsAt: new Date("2026-08-01T00:00:00Z"),
        extensionWindowOpen: false,
      },
      new Date("2026-02-02T00:00:00Z"),
    );
    assert.equal(decision, "revoke_completed");
  });

  it("keeps an extension open after completion until the new end date", () => {
    const decision = decideAccess(
      {
        lmsAccess: "open",
        revokeReason: null,
        completedAt: new Date("2026-02-01T00:00:00Z"),
        accessEndsAt: new Date("2026-05-01T00:00:00Z"),
        extensionWindowOpen: true,
      },
      new Date("2026-03-01T00:00:00Z"),
    );
    assert.equal(decision, "allow");
  });

  it("revokes when the extension window ends", () => {
    const decision = decideAccess(
      {
        lmsAccess: "open",
        revokeReason: null,
        completedAt: new Date("2026-02-01T00:00:00Z"),
        accessEndsAt: new Date("2026-03-01T00:00:00Z"),
        extensionWindowOpen: false,
      },
      new Date("2026-03-02T00:00:00Z"),
    );
    assert.equal(decision, "revoke_completed");
  });

  it("revokes when time ends before completion", () => {
    const decision = decideAccess(
      {
        lmsAccess: "open",
        revokeReason: null,
        completedAt: null,
        accessEndsAt: new Date("2026-03-01T00:00:00Z"),
        extensionWindowOpen: false,
      },
      new Date("2026-03-02T00:00:00Z"),
    );
    assert.equal(decision, "revoke_time");
  });

  it("refuses a refunded enrolment", () => {
    const decision = decideAccess(
      {
        lmsAccess: "revoked",
        revokeReason: "refunded",
        completedAt: null,
        accessEndsAt: new Date("2026-12-01T00:00:00Z"),
        extensionWindowOpen: false,
      },
      new Date("2026-06-01T00:00:00Z"),
    );
    assert.equal(decision, "refuse");
  });
});

describe("one enrolment", () => {
  it("blocks a second enrolment and an open invite", () => {
    assert.equal(enrolmentBlock({ alreadyEnrolled: true, openInvite: false }), "enrolled");
    assert.equal(enrolmentBlock({ alreadyEnrolled: false, openInvite: true }), "invited");
    assert.match(enrolledMessage(true), /extension/);
  });
});

describe("refunds for one person among many", () => {
  it("refunds only that person's seat and their extension share", () => {
    const parts = [
      { pfPaymentId: "seat-payment", shareCents: 782000, percent: 50 },
      { pfPaymentId: "extension-payment", shareCents: 150000, percent: 50 },
    ];
    assert.deepEqual(refundSplits(parts), [
      { pfPaymentId: "seat-payment", amountCents: 391000 },
      { pfPaymentId: "extension-payment", amountCents: 75000 },
    ]);
    assert.equal(refundTotal(parts), partialAmount(782000, 50) + partialAmount(150000, 50));
  });
});

describe("payfast signature", () => {
  it("is stable and includes the passphrase", () => {
    const fields = { merchant_id: "10000100", amount: "10.00", item_name: "Course" };
    const first = payfastSignature(fields, "secret");
    const second = payfastSignature(fields, "secret");
    const other = payfastSignature(fields, "different");
    assert.equal(first, second);
    assert.notEqual(first, other);
    assert.equal(first.length, 32);
  });
});

describe("refund retries", () => {
  const planned = [
    { pfPaymentId: "seat-order", amountCents: 50000 },
    { pfPaymentId: "extension-order", amountCents: 10000 },
  ];

  it("sends only the refunds not yet saved after a failure part-way", () => {
    const sent = [{ pfPaymentId: "seat-order", amountCents: 50000, refundId: "r1" }];
    assert.deepEqual(remainingRefunds(planned, sent), [{ pfPaymentId: "extension-order", amountCents: 10000 }]);
  });

  it("never refunds a payment twice, even if the amount was recalculated", () => {
    const sent = [
      { pfPaymentId: "seat-order", amountCents: 49999, refundId: "r1" },
      { pfPaymentId: "extension-order", amountCents: 10000, refundId: "r2" },
    ];
    assert.deepEqual(remainingRefunds(planned, sent), []);
  });

  it("sends everything on the first attempt", () => {
    assert.deepEqual(remainingRefunds(planned, []), planned);
  });

  it("treats old rows of plain refund ids as fully refunded", () => {
    assert.deepEqual(readSentRefunds(["r1", "r2"]), { sent: [], legacyComplete: true });
    assert.deepEqual(readSentRefunds(null), { sent: [], legacyComplete: false });
    const saved = [{ pfPaymentId: "seat-order", amountCents: 50000, refundId: "r1" }];
    assert.deepEqual(readSentRefunds(saved), { sent: saved, legacyComplete: false });
  });
});
