// The organisation progress report as a PDF (A4 landscape).

import { PdfDocument, hex, type Rgb } from "./pdf";
import { ENDING_SOON_DAYS, extensionLabel, paceLabel, reportDate, reportDateTime, type Pace, type ProgressReport } from "./report";

const NAVY = hex("#234b87");
const DEEP = hex("#16325c");
const INK = hex("#32373c");
const MUTED = hex("#6b7280");
const LINE = hex("#dce6f0");
const MIST = hex("#e8f1fa");
const BLUE = hex("#2e5d9f");
const WHITE: Rgb = [1, 1, 1];
const AMBER = hex("#b45309");
const RED = hex("#b91c1c");

const PACE_COLOUR: Record<Pace, Rgb> = { on_track: hex("#047857"), behind: AMBER, at_risk: RED, completed: BLUE };

const MARGIN = 36;
const ROW = 30;
const PAD = 6;
const FOOTER_TOP = 545;

type Column = { key: string; label: string; width: number; align?: "right" };
const COLUMNS: Column[] = [
  { key: "learner", label: "Learner", width: 190 },
  { key: "course", label: "Course", width: 154 },
  { key: "started", label: "Started", width: 70 },
  { key: "progress", label: "Progress", width: 100 },
  { key: "ends", label: "Access ends", width: 72 },
  { key: "left", label: "Days left", width: 50, align: "right" },
  { key: "ext", label: "Extensions", width: 65 },
  { key: "pace", label: "Pace", width: 63 },
];

export function progressReportPdf(report: ProgressReport): Uint8Array {
  const pdf = new PdfDocument();
  const right = pdf.width - MARGIN;
  let y = firstPage(pdf, report);

  if (report.rows.length === 0) {
    pdf.text(MARGIN, y + 20, "No learners have an active seat right now.", { size: 11, color: INK });
  } else {
    y = tableHeader(pdf, y);
    for (const row of report.rows) {
      if (y + ROW > FOOTER_TOP - 10) {
        pdf.addPage();
        y = tableHeader(pdf, MARGIN);
      }
      let x = MARGIN + PAD;
      const cell = (index: number) => {
        const column = COLUMNS[index];
        const left = x;
        x += column.width;
        return { left, width: column.width - 8, right: left + column.width - 8 };
      };
      const mid = y + 18;

      const learner = cell(0);
      pdf.text(learner.left, y + 13, pdf.fit(row.name, learner.width, 9, true), { size: 9, bold: true, color: DEEP });
      pdf.text(learner.left, y + 24, pdf.fit(row.email, learner.width, 7.5), { size: 7.5, color: MUTED });

      const course = cell(1);
      pdf.text(course.left, mid, pdf.fit(row.courseTitle, course.width, 9), { color: INK });

      pdf.text(cell(2).left, mid, reportDate(row.startedAt), { color: INK });

      const progress = cell(3);
      pdf.text(progress.left, mid, `${row.progress}%`, { bold: true, color: INK });
      const barX = progress.left + 30;
      const barWidth = progress.width - 30;
      pdf.rect(barX, mid - 5, barWidth, 5, MIST);
      pdf.rect(barX, mid - 5, (barWidth * Math.min(100, Math.max(0, row.progress))) / 100, 5, BLUE);

      pdf.text(cell(4).left, mid, reportDate(row.accessEndsAt), { color: INK });

      const left = cell(5);
      const urgent = !row.completed && row.daysLeft <= ENDING_SOON_DAYS;
      pdf.text(left.right, mid, String(row.daysLeft), { align: "right", bold: urgent, color: urgent ? (row.daysLeft <= 7 ? RED : AMBER) : INK });

      pdf.text(cell(6).left + 8, mid, extensionLabel(row.extensions, row.extensionMonths), { color: INK });

      pdf.text(cell(7).left, mid, paceLabel[row.pace], { bold: true, color: PACE_COLOUR[row.pace] });

      y += ROW;
      pdf.line(MARGIN, y, right, y, LINE);
    }
  }

  const freshness = report.dataAsOf
    ? `Progress data last pulled from TalentLMS: ${reportDateTime(report.dataAsOf)} (SAST)${report.missingSync ? ". Some learners have no progress reading yet." : ""}`
    : "Progress data has not been pulled from TalentLMS yet.";
  for (let page = 0; page < pdf.pageCount; page++) {
    pdf.usePage(page);
    pdf.line(MARGIN, FOOTER_TOP, right, FOOTER_TOP, LINE);
    pdf.text(MARGIN, FOOTER_TOP + 16, freshness, { size: 8.5, bold: true, color: INK });
    pdf.text(MARGIN, FOOTER_TOP + 29, "Pace compares progress with the share of access time already used, extensions included.", {
      size: 7.5,
      color: MUTED,
    });
    pdf.text(right, FOOTER_TOP + 16, `Page ${page + 1} of ${pdf.pageCount}`, { size: 8.5, align: "right", color: MUTED });
  }
  return pdf.toBytes(`Learner progress report - ${report.organisation}`);
}

/** Title band and summary figures; returns where the table starts. */
function firstPage(pdf: PdfDocument, report: ProgressReport): number {
  pdf.addPage();
  pdf.rect(0, 0, pdf.width, 78, NAVY);
  pdf.text(MARGIN, 30, "CDE ACADEMY", { size: 8, bold: true, color: hex("#a9dcf8") });
  pdf.text(MARGIN, 54, "Learner progress report", { size: 20, bold: true, color: WHITE });
  pdf.text(pdf.width - MARGIN, 36, pdf.fit(report.organisation, 300, 11, true), { size: 11, bold: true, color: WHITE, align: "right" });
  pdf.text(pdf.width - MARGIN, 54, `Generated ${reportDateTime(report.generatedAt)} (SAST)`, { size: 8.5, color: WHITE, align: "right" });

  const { summary } = report;
  const tiles: [string, string, Rgb][] = [
    ["Active learners", String(summary.learners), DEEP],
    ["Average progress", `${summary.averageProgress}%`, DEEP],
    ["On track", String(summary.onTrack), PACE_COLOUR.on_track],
    ["Behind", String(summary.behind), AMBER],
    ["At risk", String(summary.atRisk), RED],
    [`Ending in ${ENDING_SOON_DAYS} days`, String(summary.endingSoon), DEEP],
  ];
  const gap = 10;
  const tileWidth = (pdf.width - MARGIN * 2 - gap * (tiles.length - 1)) / tiles.length;
  tiles.forEach(([label, value, tone], i) => {
    const x = MARGIN + i * (tileWidth + gap);
    pdf.rect(x, 96, tileWidth, 52, MIST);
    pdf.text(x + 10, 114, label, { size: 8, color: MUTED });
    pdf.text(x + 10, 138, value, { size: 18, bold: true, color: tone });
  });
  return 166;
}

function tableHeader(pdf: PdfDocument, y: number): number {
  pdf.rect(MARGIN, y, pdf.width - MARGIN * 2, 20, MIST);
  let x = MARGIN + PAD;
  for (const column of COLUMNS) {
    const at = column.align === "right" ? x + column.width - 8 : column.key === "ext" ? x + 8 : x;
    pdf.text(at, y + 13.5, column.label, {
      size: 8,
      bold: true,
      color: NAVY,
      align: column.align,
    });
    x += column.width;
  }
  return y + 20;
}
