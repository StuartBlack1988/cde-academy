import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { alreadyRegisteredEmail, courseCompletedEmail, crudFailureEmail, crudRecoveredEmail, formatRands, seatExtensionRequestEmail, seatInviteEmail, setPasswordEmail } from "../lib/emails.ts";

describe("emails", () => {
  it("escapes names so they cannot add HTML or links", () => {
    const email = setPasswordEmail({
      name: '<a href="https://evil.example">Click</a>',
      url: "https://site.example/set-password?token_hash=abc&type=recovery",
      reason: "register",
    });
    assert.ok(!email.html.includes('<a href="https://evil.example">'));
    assert.ok(email.html.includes("&lt;a href=&quot;https://evil.example&quot;&gt;"));
  });

  it("keeps the link working and gives a plain-text version", () => {
    const url = "https://site.example/set-password?token_hash=abc&type=recovery";
    const email = setPasswordEmail({ name: "Ann", url, reason: "reset", username: "ann" });
    assert.ok(email.html.includes('href="https://site.example/set-password?token_hash=abc&amp;type=recovery"'));
    assert.ok(email.text.includes(url));
    assert.ok(email.text.includes("ann"));
  });

  it("formats money like the site", () => {
    assert.equal(formatRands(782000).replace(/\s/g, " "), "R7 820,00");
  });

  it("names the organisation and course in a seat invite", () => {
    const email = seatInviteEmail({
      learnerName: "Ann",
      courseTitle: "Foundation Course",
      organisation: "Test Clinic A",
      link: "https://site.example/accept?token=t",
      hasAccount: false,
      acceptBy: "2027-01-31T00:00:00Z",
      accessMonths: 6,
    });
    assert.match(email.subject, /Test Clinic A/);
    assert.ok(email.html.includes("Foundation Course"));
  });

  it("tells the organisation who wants more time and links to the organisation portal", () => {
    const email = seatExtensionRequestEmail({
      learnerName: "<b>Ann</b>",
      learnerEmail: "ann@example.com",
      courseTitle: "Foundation Course",
      organisation: "Test Clinic A",
      accessEndsAt: "2027-01-31T00:00:00Z",
      progress: 40,
      monthPriceCents: 150000,
      origin: "https://site.example",
    });
    assert.match(email.subject, /Foundation Course/);
    assert.ok(email.html.includes("ann@example.com"));
    assert.ok(email.html.includes("40%"));
    assert.ok(email.html.includes('href="https://site.example/client?tab=seats"'));
    assert.ok(!email.html.includes("<b>Ann</b>"));
  });
});

describe("CRUD emails", () => {
  it("names the job, date and reason, and links to the run", () => {
    const email = crudFailureEmail({
      jobLabel: "TalentLMS Sync",
      runDate: "2026-12-14",
      status: "failed",
      reason: "TalentLMS rejected the API key.",
      url: "https://site.example/admin?tab=system&run=abc#run-details",
    });
    assert.match(email.subject, /^TalentLMS Sync failed: 14 December 2026$/);
    assert.ok(email.html.includes("TalentLMS rejected the API key."));
    assert.ok(email.html.includes('href="https://site.example/admin?tab=system&amp;run=abc#run-details"'));
    assert.ok(email.text.includes("View in the System tab: https://site.example/admin?tab=system&run=abc#run-details"));
  });

  it("counts the errors of a partial run and escapes failure text", () => {
    const email = crudFailureEmail({
      jobLabel: "TalentLMS Sync",
      runDate: "2026-12-14",
      status: "partial",
      reason: "3 of 120 enrolments failed.",
      counts: { checked: 120, created: 0, updated: 4, deleted: 0, flagged: 1, failed: 3 },
      items: ["<b>Foundation Course</b>: re-enrol failed"],
      moreItems: 2,
      url: null,
    });
    assert.match(email.subject, /finished with 3 errors/);
    assert.ok(!email.html.includes("<b>Foundation Course</b>"));
    assert.ok(email.text.includes("first 1 of 3"));
  });

  it("says when a job did not run, and when it recovered", () => {
    assert.match(crudFailureEmail({ jobLabel: "TalentLMS Sync", runDate: "2026-12-14", status: "missed", reason: "No run was recorded.", url: null }).subject, /did not run/);
    assert.match(crudRecoveredEmail({ jobLabel: "TalentLMS Sync", runDate: "2026-12-14", url: null }).subject, /^TalentLMS Sync recovered/);
  });

  it("tells an existing account's owner how to add a portal, without changing anything", () => {
    const adding = alreadyRegisteredEmail({ role: "client", username: "ann", hasRole: false, origin: "https://site.example" });
    assert.ok(adding.text.includes("https://site.example/login?next=%2Fprofile%3Fsection%3Dportals"));
    assert.match(adding.text, /Organisation portal/);
    const already = alreadyRegisteredEmail({ role: "student", username: "ann", hasRole: true, origin: "https://site.example" });
    assert.ok(already.text.includes("https://site.example/login"));
    assert.ok(!already.text.includes("next="));
    assert.match(already.text, /nothing to register/);
  });
});

describe("course completed email", () => {
  const base = { name: "Thandi", courseTitle: "Foundation Course", completedAt: "2026-12-10T08:00:00Z", cpdPoints: 30, accreditation: "Accredited for 30 CEUs.", nursingNumber: "", origin: "https://academy.example" };

  it("says the HPCSA submission is done for them when they gave a number", () => {
    const email = courseCompletedEmail({ ...base, hpcsaNumber: "MP 0123456" });
    assert.match(email.text, /HPCSA number: MP 0123456/);
    assert.match(email.text, /You don't need to do anything/);
  });

  it("asks for an HPCSA number when there is none", () => {
    const email = courseCompletedEmail({ ...base, hpcsaNumber: "" });
    assert.doesNotMatch(email.text, /HPCSA number:/);
    assert.match(email.text, /add your HPCSA number to your profile/);
  });
});
