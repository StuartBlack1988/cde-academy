import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatRands, seatExtensionRequestEmail, seatInviteEmail, setPasswordEmail } from "../lib/emails.ts";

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

  it("tells the organisation who wants more time and links to the client portal", () => {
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
    assert.ok(email.html.includes('href="https://site.example/client#seats"'));
    assert.ok(!email.html.includes("<b>Ann</b>"));
  });
});
