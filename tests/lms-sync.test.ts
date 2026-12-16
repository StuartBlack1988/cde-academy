import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  courseStatus,
  fillMissedDays,
  isRecovery,
  isStale,
  needsAlert,
  parseRoster,
  planSync,
  runStatus,
  sastDate,
  type LocalEnrolment,
  type RosterEntry,
} from "../lib/lms-sync.ts";

const now = new Date("2026-12-14T00:00:00Z");

function local(overrides: Partial<LocalEnrolment> = {}): LocalEnrolment {
  return {
    id: "e1",
    talentlmsUserId: "11",
    lmsAccess: "open",
    completedAt: null,
    progressPercent: 40,
    lmsStatus: "enrolled",
    lmsEnrolledAt: "2026-01-01T00:00:00.000Z",
    lmsTimeSpentSeconds: 600,
    ...overrides,
  };
}

function remote(overrides: Partial<RosterEntry> = {}): RosterEntry {
  return {
    userId: "11",
    name: "Ann Learner",
    percent: 40,
    completedAt: null,
    enrolledAt: "2026-01-01T00:00:00.000Z",
    timeSpentSeconds: 600,
    ...overrides,
  };
}

describe("parseRoster", () => {
  it("keeps learners and reads TalentLMS's strings and timestamps", () => {
    const roster = parseRoster([
      { id: "1", name: "Teacher", role: "instructor", completion_percentage: "0" },
      {
        id: "11",
        name: " Ann ",
        role: "learner",
        completion_percentage: "99.6",
        completed_on_timestamp: "",
        enrolled_on_timestamp: "1767225600",
        total_time_seconds: 3725,
      },
    ]);
    assert.equal(roster.length, 1);
    assert.deepEqual(roster[0], {
      userId: "11",
      name: "Ann",
      percent: 100,
      completedAt: null,
      enrolledAt: "2026-01-01T00:00:00.000Z",
      timeSpentSeconds: 3725,
    });
  });

  it("treats a missing percentage as 0 and clamps odd values", () => {
    const [a, b] = parseRoster([
      { id: "1", role: "learner" },
      { id: "2", role: "learner", completion_percentage: "250" },
    ]);
    assert.equal(a.percent, 0);
    assert.equal(a.timeSpentSeconds, null);
    assert.equal(b.percent, 100);
  });
});

describe("planSync", () => {
  it("does nothing when both sides agree", () => {
    const plan = planSync([local()], [remote()], now);
    assert.deepEqual(plan.actions, []);
    assert.deepEqual(plan.seen, ["e1"]);
  });

  it("updates only the fields that changed", () => {
    const plan = planSync([local()], [remote({ percent: 55, timeSpentSeconds: 900 })], now);
    assert.deepEqual(plan.actions, [
      { kind: "update", enrolmentId: "e1", changes: { progress_percent: 55, lms_time_spent_seconds: 900 }, completedNow: false },
    ]);
  });

  it("marks completion from TalentLMS and asks for an access check", () => {
    const plan = planSync([local()], [remote({ percent: 100, completedAt: "2026-12-10T08:00:00.000Z" })], now);
    const action = plan.actions[0];
    assert.equal(action.kind, "update");
    if (action.kind !== "update") return;
    assert.equal(action.changes.completed_at, "2026-12-10T08:00:00.000Z");
    assert.equal(action.completedNow, true);
  });

  it("does not move an existing completion date", () => {
    const plan = planSync([local({ completedAt: "2026-11-01T00:00:00Z", progressPercent: 100 })], [remote({ percent: 100, completedAt: "2026-12-10T08:00:00Z" })], now);
    assert.deepEqual(plan.actions, []);
  });

  it("re-enrols an open enrolment that is missing from the course", () => {
    const plan = planSync([local()], [], now);
    assert.deepEqual(plan.actions, [{ kind: "reenrol", enrolmentId: "e1", talentlmsUserId: "11" }]);
    assert.deepEqual(plan.seen, []);
  });

  it("removes a learner whose access ended here but who is still on the course", () => {
    const plan = planSync([local({ lmsAccess: "revoked" })], [remote()], now);
    assert.deepEqual(plan.actions, [{ kind: "remove", enrolmentId: "e1", talentlmsUserId: "11" }]);
  });

  it("never removes a learner over a refunded enrolment when they bought the course again", () => {
    const refunded = local({ id: "old", lmsAccess: "revoked", lmsStatus: "removed" });
    const rebought = local({ id: "new" });
    for (const order of [[refunded, rebought], [rebought, refunded]]) {
      const plan = planSync(order, [remote()], now);
      assert.deepEqual(plan.actions, [], "The open enrolment owns the TalentLMS enrolment");
      assert.deepEqual(plan.seen, ["new"]);
    }
    const unmarked = planSync([local({ id: "old", lmsAccess: "revoked" }), rebought], [remote()], now);
    assert.deepEqual(unmarked.actions, [{ kind: "update", enrolmentId: "old", changes: { lms_status: "removed" }, completedNow: false }]);
  });

  it("records that an ended enrolment is off the course, once", () => {
    const first = planSync([local({ lmsAccess: "revoked" })], [], now);
    assert.deepEqual(first.actions, [{ kind: "update", enrolmentId: "e1", changes: { lms_status: "removed" }, completedNow: false }]);
    const again = planSync([local({ lmsAccess: "revoked", lmsStatus: "removed" })], [], now);
    assert.deepEqual(again.actions, []);
  });

  it("flags TalentLMS learners with no enrolment here instead of enrolling them", () => {
    const plan = planSync([], [remote({ userId: "99", name: "Walk-in" })], now);
    assert.deepEqual(plan.actions, [{ kind: "flag", talentlmsUserId: "99", name: "Walk-in" }]);
  });

  it("leaves enrolments still waiting for a TalentLMS user to the queue", () => {
    const plan = planSync([local({ talentlmsUserId: null })], [], now);
    assert.deepEqual(plan.actions, []);
  });
});

describe("run status", () => {
  it("is a success when nothing failed", () => {
    assert.equal(runStatus({ fatal: false, failedItems: 0, courses: 2, coursesFailed: 0 }), "success");
  });

  it("is partial when some items failed", () => {
    assert.equal(runStatus({ fatal: false, failedItems: 3, courses: 2, coursesFailed: 1 }), "partial");
  });

  it("fails when the run could not finish or every course failed", () => {
    assert.equal(runStatus({ fatal: true, failedItems: 0, courses: 0, coursesFailed: 0 }), "failed");
    assert.equal(runStatus({ fatal: false, failedItems: 2, courses: 2, coursesFailed: 2 }), "failed");
  });

  it("alerts on failed, partial and missed runs", () => {
    assert.deepEqual(["success", "partial", "failed", "missed", "running"].map(needsAlert), [false, true, true, true, false]);
  });

  it("reports a recovery only for a success after a problem", () => {
    assert.equal(isRecovery("failed", "success"), true);
    assert.equal(isRecovery("running", "success"), true);
    assert.equal(isRecovery(null, "success"), false);
    assert.equal(isRecovery("success", "success"), false);
    assert.equal(isRecovery("failed", "partial"), false);
  });

  it("treats a run still going after 15 minutes as stopped", () => {
    assert.equal(isStale("running", "2026-12-13T23:50:00Z", now), false);
    assert.equal(isStale("running", "2026-12-13T23:40:00Z", now), true);
    assert.equal(isStale("failed", "2026-12-13T20:00:00Z", now), false);
  });
});

describe("course status", () => {
  it("is failed when the course could not be read, partial when some items failed", () => {
    assert.equal(courseStatus({ fetchFailed: true, failedItems: 0 }), "failed");
    assert.equal(courseStatus({ fetchFailed: false, failedItems: 2 }), "partial");
    assert.equal(courseStatus({ fetchFailed: false, failedItems: 0 }), "success");
  });
});

describe("run dates", () => {
  it("uses the South African date", () => {
    assert.equal(sastDate(new Date("2026-12-13T21:59:00Z")), "2026-12-13");
    assert.equal(sastDate(new Date("2026-12-13T22:00:00Z")), "2026-12-14");
  });

  it("fills past days with no run as missed, from the first run onwards", () => {
    const rows = [
      { run_date: "2026-12-14", status: "success" },
      { run_date: "2026-12-12", status: "failed" },
    ];
    const days = fillMissedDays(rows, { today: "2026-12-14", days: 5, firstRunDate: "2026-12-11" });
    assert.deepEqual(
      days.map((day) => [day.run_date, day.status]),
      [
        ["2026-12-14", "success"],
        ["2026-12-13", "missed"],
        ["2026-12-12", "failed"],
        ["2026-12-11", "missed"],
      ],
    );
  });

  it("keeps every run of a day, newest first", () => {
    const rows = [
      { run_date: "2026-12-14", status: "success", id: "c" },
      { run_date: "2026-12-14", status: "failed", id: "b" },
      { run_date: "2026-12-13", status: "partial", id: "a" },
    ];
    const days = fillMissedDays(rows, { today: "2026-12-14", days: 3, firstRunDate: "2026-12-12" });
    assert.deepEqual(
      days.map((day) => [day.run_date, day.status]),
      [
        ["2026-12-14", "success"],
        ["2026-12-14", "failed"],
        ["2026-12-13", "partial"],
        ["2026-12-12", "missed"],
      ],
    );
  });

  it("does not call today missed before its run", () => {
    const days = fillMissedDays([], { today: "2026-12-14", days: 3, firstRunDate: "2026-12-13" });
    assert.deepEqual(days.map((day) => day.run_date), ["2026-12-13"]);
  });
});
