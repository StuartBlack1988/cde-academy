import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { MAX_ATTEMPTS, gaveUp, nextRetryAt, retryDelayMs, retryDue } from "../lib/retry.ts";

const MINUTE = 60 * 1000;
const now = new Date("2026-12-15T10:00:00Z");

describe("order retry backoff", () => {
  it("waits 5, 10, 20 minutes, doubling, and never more than 6 hours", () => {
    assert.equal(retryDelayMs(1), 5 * MINUTE);
    assert.equal(retryDelayMs(2), 10 * MINUTE);
    assert.equal(retryDelayMs(3), 20 * MINUTE);
    assert.equal(retryDelayMs(8), 6 * 60 * MINUTE);
    assert.equal(retryDelayMs(500), 6 * 60 * MINUTE);
  });

  it("stops after MAX_ATTEMPTS failures, roughly a day after the first", () => {
    assert.equal(nextRetryAt(MAX_ATTEMPTS, now), null);
    assert.equal(gaveUp(MAX_ATTEMPTS), true);
    assert.equal(gaveUp(MAX_ATTEMPTS - 1), false);
    let total = 0;
    for (let failures = 1; failures < MAX_ATTEMPTS; failures++) total += retryDelayMs(failures);
    assert.ok(total > 18 * 60 * MINUTE && total < 30 * 60 * MINUTE, `total wait ${total / MINUTE} minutes`);
  });

  it("tries a new or due step, but not a complete, waiting or stopped one", () => {
    assert.equal(retryDue({ status: "pending", failures: 0, retryAt: null }, now), true);
    assert.equal(retryDue({ status: "failed", failures: 2, retryAt: "2026-12-15T09:59:00Z" }, now), true);
    assert.equal(retryDue({ status: "failed", failures: 2, retryAt: "2026-12-15T10:05:00Z" }, now), false);
    assert.equal(retryDue({ status: "complete", failures: 0, retryAt: null }, now), false);
    assert.equal(retryDue({ status: "failed", failures: MAX_ATTEMPTS, retryAt: null }, now), false);
  });
});
