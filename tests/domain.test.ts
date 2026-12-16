import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accessLapsed, addMonths, canExtend, decideAccess, enrolmentBlock, enrolledMessage, holdFeeProblem, holdStage, nextEndDate } from "../lib/access.ts";
import { cleanPermissions, coverageProblem, permissionsOnlyHeldBy } from "../lib/org-permissions.ts";
import { allocateRefund, monthsUsed, readSentRefunds, refundBlockedByProgress, refundQuote, remainingRefunds } from "../lib/refund-math.ts";
import { payfastApiSignature, payfastEncode, payfastItnSignature, payfastSignature, readRefundQuery, refundDefinitelyRejected, refundPlan, refundReplyOutcome } from "../lib/payfast.ts";

describe("access windows", () => {
  it("adds months onto a running enrolment from its end date", () => {
    const now = new Date("2026-01-15T00:00:00Z");
    const end = new Date("2026-04-01T00:00:00Z");
    assert.equal(nextEndDate(end, 2, now).toISOString(), addMonths(end, 2).toISOString());
  });

  it("charges the lapsed extension fee only once access has run out", () => {
    const now = new Date("2026-06-15T00:00:00Z");
    assert.equal(accessLapsed(new Date("2026-06-16T00:00:00Z"), now), false);
    assert.equal(accessLapsed(new Date("2026-06-15T00:00:00Z"), now), true);
    assert.equal(accessLapsed(new Date("2026-03-01T00:00:00Z"), now), true);
  });

  it("restarts a lapsed enrolment from today, however long ago it ended", () => {
    const now = new Date("2026-06-15T00:00:00Z");
    assert.equal(nextEndDate(new Date("2026-03-01T00:00:00Z"), 1, now).toISOString(), addMonths(now, 1).toISOString());
    assert.equal(nextEndDate(new Date("2024-03-01T00:00:00Z"), 1, now).toISOString(), addMonths(now, 1).toISOString());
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

describe("refunds by usage", () => {
  const start = new Date("2026-01-15T10:00:00Z");

  it("counts no months when the course was never opened", () => {
    assert.equal(monthsUsed(null, new Date("2026-06-01T00:00:00Z")), 0);
  });

  it("counts a started month as a whole month", () => {
    assert.equal(monthsUsed(start, new Date("2026-01-15T10:00:01Z")), 1);
    assert.equal(monthsUsed(start, new Date("2026-02-15T10:00:00Z")), 1);
    assert.equal(monthsUsed(start, new Date("2026-02-15T10:00:01Z")), 2);
    assert.equal(monthsUsed(start, new Date("2026-04-20T00:00:00Z")), 4);
  });

  it("handles month ends", () => {
    const endOfJan = new Date("2026-01-31T00:00:00Z");
    assert.equal(monthsUsed(endOfJan, new Date("2026-02-28T00:00:00Z")), 1);
    assert.equal(monthsUsed(endOfJan, new Date("2026-03-01T00:00:00Z")), 2);
  });

  it("refunds what was paid less the admin fee and the months used", () => {
    const quote = refundQuote({ paidCents: 600000, adminFeeCents: 50000, monthPriceCents: 40000, monthsUsed: 3 });
    assert.equal(quote.usageCents, 120000);
    assert.equal(quote.retainedCents, 170000);
    assert.equal(quote.refundableCents, 430000);
  });

  it("refunds everything but the admin fee when nothing was used", () => {
    assert.equal(refundQuote({ paidCents: 600000, adminFeeCents: 50000, monthPriceCents: 40000, monthsUsed: 0 }).refundableCents, 550000);
  });

  it("stops refunds once progress is above the admin's limit, judged at the limit itself as allowed", () => {
    const at = (progressPercent: number, maxPercent: number, completed = false) => refundBlockedByProgress({ progressPercent, completed, maxPercent });
    assert.equal(at(30, 30), false, "Exactly at the limit can still ask");
    assert.equal(at(31, 30), true);
    assert.equal(at(0, 0), false, "A limit of 0 allows a course not yet started");
    assert.equal(at(1, 0), true);
    assert.equal(at(99, 100), false, "100 means only completion stops it");
    assert.equal(at(100, 100), true, "100% is a completed course");
    assert.equal(at(10, 100, true), true, "A completed course can't be refunded whatever its progress shows");
  });

  it("never goes below nothing", () => {
    const quote = refundQuote({ paidCents: 100000, adminFeeCents: 50000, monthPriceCents: 40000, monthsUsed: 5 });
    assert.equal(quote.refundableCents, 0);
    assert.equal(quote.retainedCents, 100000);
  });

  it("spreads a refund over the payments, newest first", () => {
    const parts = [
      { pfPaymentId: "enrolment", shareCents: 500000 },
      { pfPaymentId: "extension", shareCents: 80000 },
    ];
    assert.deepEqual(allocateRefund(parts, 300000), [
      { pfPaymentId: "enrolment", amountCents: 220000 },
      { pfPaymentId: "extension", amountCents: 80000 },
    ]);
    assert.deepEqual(allocateRefund(parts, 50000), [{ pfPaymentId: "extension", amountCents: 50000 }]);
    assert.deepEqual(allocateRefund(parts, 0), []);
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

  it("checks an ITN over every field Payfast sent, empty ones included", () => {
    const fields = { m_payment_id: "abc", item_name: "Course (VLCD)", custom_str2: "", custom_int1: "", amount_fee: "-52.90" };
    const expected = createHash("md5")
      .update("m_payment_id=abc&item_name=Course+%28VLCD%29&custom_str2=&custom_int1=&amount_fee=-52.90&passphrase=secret")
      .digest("hex");
    assert.equal(payfastItnSignature(fields, "secret"), expected);
    assert.notEqual(payfastSignature(fields, "secret"), expected, "The payment form's signer skips empty fields");
  });

  it("encodes like PHP urlencode, which Payfast signs with", () => {
    assert.equal(payfastEncode(" Course (CPD) - O'Brien's! * ~ & 50% "), "Course+%28CPD%29+-+O%27Brien%27s%21+%2A+%7E+%26+50%25");
    assert.equal(payfastEncode("Café"), "Caf%C3%A9");
  });

  it("signs API calls over every field and the passphrase, sorted by name", () => {
    const headers = { "merchant-id": "10000100", version: "v1", timestamp: "2026-12-16T14:02:55+00:00" };
    const expected = createHash("md5")
      .update("merchant-id=10000100&passphrase=jt7NOE43FZPn&timestamp=2026-12-16T14%3A02%3A55%2B00%3A00&version=v1")
      .digest("hex");
    assert.equal(payfastApiSignature(headers, "jt7NOE43FZPn"), expected);
  });
});

describe("payfast refund outcomes", () => {
  it("treats a 4xx as turned down, so the refund can be sent again", () => {
    for (const status of [400, 401, 403, 404, 409, 422, 429]) assert.equal(refundDefinitelyRejected(status), true, String(status));
  });

  it("treats a timeout or server error as unknown, so it is not sent again unchecked", () => {
    for (const status of [408, 500, 502, 503, 504]) assert.equal(refundDefinitelyRejected(status), false, String(status));
  });

  it("counts a refund as paid only when Payfast's reply says success", () => {
    assert.equal(refundReplyOutcome(200, JSON.stringify({ code: 200, status: "success", data: { response: true, message: "Success" } })), "paid");
    assert.equal(refundReplyOutcome(200, JSON.stringify({ status: "failed", data: { response: false } })), "rejected");
    assert.equal(refundReplyOutcome(200, "<html>gateway</html>"), "unknown", "An unreadable 2xx may or may not have been paid");
    assert.equal(refundReplyOutcome(400, "{}"), "rejected");
    assert.equal(refundReplyOutcome(503, ""), "unknown");
  });
});

describe("payfast refund query", () => {
  const reply = (over: Record<string, unknown> = {}) =>
    readRefundQuery({
      status: "REFUNDABLE",
      amount_available_for_refund: 230000,
      refund_full: { method: "BANK_PAYOUT" },
      refund_partial: { method: "PAYMENT_SOURCE" },
      bank_names: [{ bank_name: "FNB", label: "FNB" }, { bank_name: "STANDARD", label: "Standard Bank" }],
      errors: [],
      ...over,
    });

  it("reads the amount left, the methods and the banks", () => {
    const query = reply();
    assert.equal(query.availableCents, 230000);
    assert.deepEqual([query.fullMethod, query.partialMethod], ["BANK_PAYOUT", "PAYMENT_SOURCE"]);
    assert.deepEqual(query.banks[1], { value: "STANDARD", label: "Standard Bank" });
  });

  it("uses the full-refund method for everything that's left and the partial one for less", () => {
    assert.deepEqual(refundPlan(reply(), 230000), { method: "BANK_PAYOUT" });
    assert.deepEqual(refundPlan(reply(), 200000), { method: "PAYMENT_SOURCE" });
  });

  it("refuses more than is left, a payment that can't be refunded, and an unknown method", () => {
    assert.match((refundPlan(reply(), 230001) as { refused: string }).refused, /only R2300\.00 left/);
    assert.match((refundPlan(reply({ status: "NOT_AVAILABLE", errors: ["Too old"] }), 100) as { refused: string }).refused, /Too old/);
    assert.ok("refused" in refundPlan(reply({ refund_partial: { method: "SOMETHING_NEW" } }), 100));
    assert.ok("refused" in refundPlan(readRefundQuery(null), 100), "An empty reply is not refundable");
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

describe("organisation permissions", () => {
  const all = ["buy_seats", "invite_learners", "view_reports", "org_settings"] as const;

  it("keeps known permissions only, in a fixed order", () => {
    assert.deepEqual(cleanPermissions(["org_settings", "nope", "buy_seats", "buy_seats"]), ["buy_seats", "org_settings"]);
  });

  it("makes a lone admin keep every permission", () => {
    const solo = [{ userId: "a", permissions: [...all] }];
    assert.ok(coverageProblem(solo, { userId: "a", permissions: ["buy_seats", "invite_learners", "view_reports"] }));
    assert.equal(coverageProblem(solo, { userId: "a", permissions: [...all] }), null);
  });

  it("lets two admins split the permissions, as long as each one is held", () => {
    const pair = [
      { userId: "a", permissions: [...all] },
      { userId: "b", permissions: [...all] },
    ];
    assert.equal(coverageProblem(pair, { userId: "a", permissions: ["buy_seats", "org_settings"] }), null);
    const split = [
      { userId: "a", permissions: ["buy_seats", "org_settings"] },
      { userId: "b", permissions: ["invite_learners", "view_reports"] },
    ];
    assert.ok(coverageProblem(split, { userId: "b", permissions: ["invite_learners"] }), "nobody would see reports");
    assert.ok(coverageProblem(split, { userId: "a", permissions: null }), "removing a leaves buying uncovered");
    assert.equal(coverageProblem(split, { userId: "b", permissions: [...all] }), null);
  });

  it("lists what only the leaving admin holds", () => {
    const team = [
      { userId: "a", permissions: ["buy_seats", "view_reports", "org_settings"] as typeof all[number][] },
      { userId: "b", permissions: ["view_reports", "invite_learners"] as typeof all[number][] },
    ];
    assert.deepEqual(permissionsOnlyHeldBy(team, "a"), ["buy_seats", "org_settings"]);
    assert.deepEqual(permissionsOnlyHeldBy(team, "b"), ["invite_learners"]);
  });
});

describe("deleted accounts", () => {
  it("never reopens or extends access closed by an account deletion", () => {
    const snapshot = {
      lmsAccess: "revoked" as const,
      revokeReason: "account_deleted" as const,
      completedAt: null,
      accessEndsAt: new Date("2099-01-01"),
      extensionWindowOpen: false,
    };
    assert.equal(decideAccess(snapshot, new Date("2026-01-01")), "refuse");
    assert.equal(canExtend(snapshot), false);
  });
});

describe("seat hold extensions", () => {
  const now = new Date("2026-12-14T10:00:00Z");
  it("extends a running hold from its hold date", () => {
    assert.equal(nextEndDate(new Date("2027-01-15T10:00:00Z"), 3, now).toISOString(), "2027-04-15T10:00:00.000Z");
  });
  it("reinstates a lapsed hold from today, however long ago it lapsed", () => {
    assert.equal(nextEndDate(new Date("2026-11-01T10:00:00Z"), 3, now).toISOString(), addMonths(now, 3).toISOString());
    assert.equal(nextEndDate(new Date("2025-01-01T10:00:00Z"), 3, now).toISOString(), addMonths(now, 3).toISOString());
  });
  it("only offers Extend in the last month before the hold date, and Reinstate once it has lapsed", () => {
    assert.equal(holdStage(new Date("2027-02-01T10:00:00Z"), now), "early");
    assert.equal(holdStage(new Date("2027-01-14T10:00:00Z"), now), "extendable");
    assert.equal(holdStage(new Date("2026-12-20T10:00:00Z"), now), "extendable");
    assert.equal(holdStage(new Date("2026-12-14T10:00:00Z"), now), "lapsed");
    assert.equal(holdStage(new Date("2026-11-01T10:00:00Z"), now), "lapsed");
  });
  it("allows a free extension or a fee of at least R5", () => {
    assert.equal(holdFeeProblem(0), null);
    assert.equal(holdFeeProblem(500), null);
    assert.match(holdFeeProblem(499) ?? "", /R5/);
    assert.ok(holdFeeProblem(-1));
    assert.ok(holdFeeProblem(12.5));
  });
});
