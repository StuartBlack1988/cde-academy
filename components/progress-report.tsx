// The organisation portal's learner progress report. The PDF download renders the same data.

import { ENDING_SOON_DAYS, extensionLabel, paceLabel, reportDate, reportDateTime, type Pace, type ProgressReport } from "@/lib/report";
import { ProgressCell } from "./seats";
import { Badge, TableWrap } from "./ui";

const paceTone: Record<Pace, "success" | "warning" | "danger" | "info"> = {
  on_track: "success",
  behind: "warning",
  at_risk: "danger",
  completed: "info",
};

export function ProgressReportView({ report }: { report: ProgressReport }) {
  const { summary } = report;
  const tiles: [string, string][] = [
    ["Active learners", String(summary.learners)],
    ["Average progress", `${summary.averageProgress}%`],
    ["On track", String(summary.onTrack)],
    ["Behind", String(summary.behind)],
    ["At risk", String(summary.atRisk)],
    [`Ending in ${ENDING_SOON_DAYS} days`, String(summary.endingSoon)],
  ];
  return (
    <section id="reports" className="card grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-navy">Learner progress</h2>
          <p className="text-sm text-ink/75">
            Everyone in your organisation with an active seat: how far through the course they are and how long their access has left, extensions
            included. Most urgent first.
          </p>
        </div>
        <a href="/api/client/report" download className="btn no-underline">
          Download PDF
        </a>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {tiles.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-mist px-4 py-3">
            <dt className="text-xs text-ink/75">{label}</dt>
            <dd className="mt-1 text-2xl font-semibold text-deep">{value}</dd>
          </div>
        ))}
      </dl>

      {report.rows.length === 0 ? (
        <p>No learners have an active seat right now. Learners show here once they accept a seat invite.</p>
      ) : (
        <TableWrap label="Learner progress">
          <table>
            <thead>
              <tr>
                <th>Learner</th>
                <th>Course</th>
                <th>Started</th>
                <th className="num">Progress</th>
                <th>Access ends</th>
                <th className="num">Days left</th>
                <th>Extensions</th>
                <th>Pace</th>
              </tr>
            </thead>
            <tbody>
              {report.rows.map((row) => {
                const urgent = !row.completed && row.daysLeft <= ENDING_SOON_DAYS;
                return (
                  <tr key={row.enrolmentId}>
                    <td>
                      <div className="font-semibold text-navy">{row.name}</div>
                      <div className="text-sm text-ink/75">{row.email}</div>
                    </td>
                    <td>{row.courseTitle}</td>
                    <td className="whitespace-nowrap">{reportDate(row.startedAt)}</td>
                    <td className="num">
                      <ProgressCell percent={row.progress} />
                    </td>
                    <td className="whitespace-nowrap">{reportDate(row.accessEndsAt)}</td>
                    <td className={`num ${urgent ? (row.daysLeft <= 7 ? "font-semibold text-red-700" : "font-semibold text-amber-800") : ""}`}>{row.daysLeft}</td>
                    <td className="whitespace-nowrap">{extensionLabel(row.extensions, row.extensionMonths)}</td>
                    <td>
                      <Badge tone={paceTone[row.pace]}>{paceLabel[row.pace]}</Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}

      <footer className="border-t border-line pt-3 text-sm">
        <p className="font-semibold text-ink">
          {report.dataAsOf ? `Progress data last pulled from TalentLMS: ${reportDateTime(report.dataAsOf)} (SAST)` : "Progress data has not been pulled from TalentLMS yet."}
          {report.dataAsOf && report.missingSync ? " Some learners have no progress reading yet." : ""}
        </p>
        <p className="text-ink/70">Pace compares progress with the share of access time already used, extensions included.</p>
      </footer>
    </section>
  );
}
