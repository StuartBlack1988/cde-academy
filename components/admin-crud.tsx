import Link from "next/link";
import { ActionForm } from "@/components/pay-form";
import { Notice, StatusBadge, TableWrap, humanise } from "@/components/ui";
import type { CrudItemView, CrudRunView, DriftView } from "@/lib/crud";
import { formatDuration } from "@/lib/lms-sync";

const zone = "Africa/Johannesburg";

function day(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: zone });
}

function time(value: string): string {
  return new Date(value).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit", timeZone: zone });
}

function stamp(value: string): string {
  return new Date(value).toLocaleString("en-ZA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zone });
}

const triggerLabels: Record<string, string> = { cron: "Scheduled", manual: "Run now", monitor: "Daily check" };

export function CrudPanel({
  runs,
  selected,
  items,
  drift,
  running,
}: {
  runs: CrudRunView[];
  selected: CrudRunView | null;
  items: CrudItemView[];
  drift: DriftView[];
  running: boolean;
}) {
  return (
    <>
      <section className="card grid gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-navy">CRUD</h2>
            <p className="text-sm text-ink/75">
              Jobs that pull data in from other systems. TalentLMS Sync runs every night at midnight (SAST) and pulls progress, completions and
              enrolments for every course. One line per job per day; running it again the same day updates that line. Admins are emailed when a
              run fails.
            </p>
          </div>
          {running ? (
            <p className="text-sm font-medium text-navy">TalentLMS Sync is running…</p>
          ) : (
            <ActionForm endpoint="/api/admin" body={{ action: "crud-run" }} label="Run TalentLMS Sync now" pendingLabel="Starting…" compact />
          )}
        </div>
        {runs.length === 0 ? (
          <p>No runs yet. The first one runs tonight at midnight, or use Run now.</p>
        ) : (
          <TableWrap label="CRUD runs">
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Job</th>
                  <th>Status</th>
                  <th>Started</th>
                  <th className="num">Duration</th>
                  <th className="num">Updated</th>
                  <th className="num">Re-enrolled</th>
                  <th className="num">Removed</th>
                  <th className="num">Flagged</th>
                  <th className="num">Failed</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => {
                  const isSelected = Boolean(selected && run.id === selected.id);
                  return (
                    <tr key={`${run.job}-${run.runDate}`} className={isSelected ? "bg-mist" : undefined} aria-current={isSelected ? "true" : undefined}>
                      <td className="whitespace-nowrap">{day(run.runDate)}</td>
                      <td className="whitespace-nowrap">{run.jobLabel}</td>
                      <td>
                        <StatusBadge status={run.status} prefix="Status" />
                      </td>
                      <td className="whitespace-nowrap">
                        {run.startedAt ? time(run.startedAt) : <span className="text-ink/60">—</span>}
                        {run.trigger ? (
                          <div className="text-xs text-ink/70">
                            {triggerLabels[run.trigger] ?? humanise(run.trigger)}
                            {run.attempts > 1 ? ` · attempt ${run.attempts}` : ""}
                          </div>
                        ) : null}
                      </td>
                      <td className="num">{run.durationMs !== null ? formatDuration(run.durationMs) : "—"}</td>
                      <td className="num">{run.counts?.updated ?? "—"}</td>
                      <td className="num">{run.counts?.created ?? "—"}</td>
                      <td className="num">{run.counts?.deleted ?? "—"}</td>
                      <td className="num">{run.counts?.flagged ?? "—"}</td>
                      <td className="num">{run.counts ? <span className={run.counts.failed ? "font-semibold text-red-800" : undefined}>{run.counts.failed}</span> : "—"}</td>
                      <td className="min-w-64 text-sm">
                        {run.error ? <p>{run.error}</p> : run.status === "success" ? <span className="text-ink/60">—</span> : null}
                        {run.alertError ? <p className="mt-1 text-red-800">Alert email: {run.alertError}</p> : null}
                        {run.id ? (
                          <Link className="mt-1 inline-block" href={`?tab=crud&run=${run.id}#run-details`}>
                            Details
                          </Link>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>

      {selected ? <RunDetails run={selected} items={items} /> : null}

      <section className="card grid gap-4">
        <div>
          <h2 className="text-xl font-semibold text-navy">In TalentLMS without an enrolment</h2>
          <p className="text-sm text-ink/75">
            Learners on a TalentLMS course who have no enrolment here, so they were not paid for through this site. The sync never enrols or removes them
            itself. Remove them in TalentLMS, or enrol them here. They leave this list once a sync no longer finds them.
          </p>
        </div>
        {drift.length === 0 ? (
          <p>None found.</p>
        ) : (
          <TableWrap label="TalentLMS learners without an enrolment">
            <table>
              <thead>
                <tr>
                  <th>Learner</th>
                  <th>TalentLMS user id</th>
                  <th>Course</th>
                  <th>First seen</th>
                  <th>Last seen</th>
                </tr>
              </thead>
              <tbody>
                {drift.map((row) => (
                  <tr key={row.id}>
                    <td>{row.name || <span className="text-ink/60">Unknown</span>}</td>
                    <td className="font-mono text-sm">{row.talentlmsUserId}</td>
                    <td>{row.courseTitle}</td>
                    <td className="whitespace-nowrap">{stamp(row.firstSeenAt)}</td>
                    <td className="whitespace-nowrap">{stamp(row.lastSeenAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>
    </>
  );
}

function RunDetails({ run, items }: { run: CrudRunView; items: CrudItemView[] }) {
  return (
    <section id="run-details" className="card grid gap-4" aria-labelledby="run-details-heading">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="run-details-heading" className="text-xl font-semibold text-navy">
          {run.jobLabel}, {day(run.runDate)}
        </h2>
        <StatusBadge status={run.status} prefix="Status" />
        <Link className="ml-auto text-sm" href="?tab=crud">
          Close
        </Link>
      </div>
      {run.error ? <Notice tone={run.status === "partial" ? "info" : "error"}>{run.error}</Notice> : null}
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
        <dt className="text-ink/70">Started</dt>
        <dd>{run.startedAt ? stamp(run.startedAt) : "—"}</dd>
        <dt className="text-ink/70">Duration</dt>
        <dd>{run.durationMs !== null ? formatDuration(run.durationMs) : "—"}</dd>
        <dt className="text-ink/70">Enrolments checked</dt>
        <dd>{run.counts?.checked ?? "—"}</dd>
        <dt className="text-ink/70">Attempt</dt>
        <dd>{run.attempts || "—"}</dd>
        <dt className="text-ink/70">Admins emailed</dt>
        <dd>{run.alertedAt ? stamp(run.alertedAt) : run.alertError ? "Failed" : "No"}</dd>
      </dl>
      {items.length === 0 ? (
        <p className="text-sm">{run.status === "success" ? "Nothing failed in this run." : "No item-level failures were recorded."}</p>
      ) : (
        <TableWrap label="Failures in this run">
          <table>
            <thead>
              <tr>
                <th>What</th>
                <th>Step</th>
                <th>Error</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item, index) => (
                <tr key={index}>
                  <td>{item.label}</td>
                  <td>{humanise(item.action)}</td>
                  <td className="text-sm">{item.message}</td>
                  <td className="whitespace-nowrap">{time(item.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </section>
  );
}
