import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PdfDocument } from "../lib/pdf.ts";
import { daysLeft, oldestSync, pace, sortRows, summarise, type ReportRow } from "../lib/report.ts";

const day = 24 * 60 * 60 * 1000;
const start = new Date("2026-01-01T00:00:00Z");
const end = new Date(start.getTime() + 100 * day);
const at = (days: number) => new Date(start.getTime() + days * day);

describe("report pace", () => {
  it("is on track when progress keeps up with time used", () => {
    assert.equal(pace({ startedAt: start, accessEndsAt: end, progress: 45, completed: false, now: at(50) }), "on_track");
  });
  it("is behind when 10 to 30 points short", () => {
    assert.equal(pace({ startedAt: start, accessEndsAt: end, progress: 30, completed: false, now: at(50) }), "behind");
  });
  it("is at risk when more than 30 points short", () => {
    assert.equal(pace({ startedAt: start, accessEndsAt: end, progress: 10, completed: false, now: at(50) }), "at_risk");
  });
  it("gives new learners room at the start", () => {
    assert.equal(pace({ startedAt: start, accessEndsAt: end, progress: 0, completed: false, now: at(5) }), "on_track");
  });
  it("counts an extension as more time, so pace eases", () => {
    const extended = new Date(end.getTime() + 100 * day);
    assert.equal(pace({ startedAt: start, accessEndsAt: extended, progress: 30, completed: false, now: at(50) }), "on_track");
  });
  it("is at risk when time has run out before finishing", () => {
    assert.equal(pace({ startedAt: start, accessEndsAt: end, progress: 95, completed: false, now: at(100) }), "at_risk");
  });
  it("reports completion over pace", () => {
    assert.equal(pace({ startedAt: start, accessEndsAt: end, progress: 100, completed: false, now: at(99) }), "completed");
    assert.equal(pace({ startedAt: start, accessEndsAt: end, progress: 80, completed: true, now: at(99) }), "completed");
  });
});

describe("report figures", () => {
  it("counts a part day as a day and never goes below zero", () => {
    assert.equal(daysLeft(end, new Date(end.getTime() - 1.5 * day)), 2);
    assert.equal(daysLeft(end, new Date(end.getTime() + day)), 0);
  });

  const row = (over: Partial<ReportRow>): ReportRow => ({
    enrolmentId: "e",
    name: "A",
    email: "a@example.com",
    courseTitle: "Course",
    startedAt: start.toISOString(),
    accessEndsAt: end.toISOString(),
    progress: 50,
    completed: false,
    daysLeft: 60,
    extensions: 0,
    extensionMonths: 0,
    pace: "on_track",
    syncedAt: null,
    ...over,
  });

  it("uses the oldest sync time and ignores rows never synced", () => {
    assert.equal(oldestSync([row({ syncedAt: "2026-12-13T08:00:00Z" }), row({ syncedAt: "2026-12-12T00:00:00Z" }), row({})]), "2026-12-12T00:00:00Z");
    assert.equal(oldestSync([row({})]), null);
  });

  it("summarises and sorts most urgent first", () => {
    const rows = [
      row({ name: "Done", pace: "completed", progress: 100, daysLeft: 3, completed: true }),
      row({ name: "Late", pace: "at_risk", progress: 10, daysLeft: 20 }),
      row({ name: "Fine", pace: "on_track", progress: 60, daysLeft: 90 }),
    ];
    const summary = summarise(rows);
    assert.equal(summary.learners, 3);
    assert.equal(summary.averageProgress, 57);
    assert.equal(summary.endingSoon, 1);
    assert.deepEqual(sortRows(rows).map((r) => r.name), ["Late", "Fine", "Done"]);
  });
});

describe("pdf writer", () => {
  it("writes a PDF whose cross-reference offsets point at each object", () => {
    const pdf = new PdfDocument();
    pdf.text(36, 40, "Zoë (test) — 50%", { bold: true });
    pdf.rect(36, 50, 100, 5, [0, 0, 1]);
    pdf.addPage();
    pdf.text(36, 40, "Page two");
    const text = new TextDecoder().decode(pdf.toBytes("Report"));
    assert.ok(text.startsWith("%PDF-1.4"));
    assert.ok(text.trimEnd().endsWith("%%EOF"));
    assert.match(text, /\/Count 2/);
    assert.match(text, /\(Zo\\353 \\\(test\\\) \\227 50%\)/);
    const xrefAt = Number(text.match(/startxref\n(\d+)/)?.[1]);
    assert.ok(text.slice(xrefAt).startsWith("xref"));
    const offsets = [...text.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((offset, i) => assert.ok(text.slice(offset).startsWith(`${i + 1} 0 obj`)));
  });

  it("shortens text that does not fit", () => {
    const pdf = new PdfDocument();
    const fitted = pdf.fit("A very long course title that will not fit", 60, 9);
    assert.ok(fitted.endsWith("…"));
    assert.ok(pdf.measure(fitted, 9) <= 60);
  });
});
