"use client";

import { Fragment, useEffect, useState } from "react";
import { StatusBadge, TableWrap, humanise } from "@/components/ui";
import type { CrudItemView, CrudRunView, RunCourseView } from "@/lib/crud";
import { formatDuration } from "@/lib/lms-sync";
import { formatDay as day, formatStamp as stamp, formatTime as time } from "@/lib/format";

const triggerLabels: Record<string, string> = { cron: "Scheduled", manual: "Run now", monitor: "Daily check" };

const COLUMNS = 11;

function rowKey(run: CrudRunView): string {
  return run.id ?? `missed-${run.runDate}`;
}

/** The CRUD run log: one line per run; selecting a line opens its details underneath. */
export function CrudRuns({ runs, openRunId }: { runs: CrudRunView[]; openRunId?: string }) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(openRunId ? [openRunId] : []));

  // A link from a failure email opens that run; bring it into view once.
  useEffect(() => {
    if (openRunId) document.getElementById(`run-${openRunId}`)?.scrollIntoView({ block: "center" });
  }, [openRunId]);

  function toggle(key: string) {
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <TableWrap label="CRUD runs">
      <table className="compact">
        <thead>
          <tr>
            <th>
              <span className="sr-only">Details</span>
            </th>
            <th>Date</th>
            <th>Started</th>
            <th>Run</th>
            <th>Status</th>
            <th className="num">Duration</th>
            <th className="num">Updated</th>
            <th className="num">Re-enrolled</th>
            <th className="num">Removed</th>
            <th className="num">Flagged</th>
            <th className="num">Failed</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((run) => {
            const key = rowKey(run);
            const expanded = open.has(key);
            const panelId = `run-panel-${key}`;
            return (
              <Fragment key={key}>
                <tr
                  id={run.id ? `run-${run.id}` : undefined}
                  className={`cursor-pointer ${expanded ? "bg-mist" : ""}`}
                  onClick={() => toggle(key)}
                >
                  <td className="w-8">
                    <button
                      type="button"
                      className="!bg-transparent !p-0 !text-navy"
                      aria-expanded={expanded}
                      aria-controls={panelId}
                      onClick={(event) => {
                        event.stopPropagation();
                        toggle(key);
                      }}
                    >
                      <span aria-hidden="true" className={`inline-block transition-transform ${expanded ? "rotate-90" : ""}`}>
                        ▸
                      </span>
                      <span className="sr-only">
                        {expanded ? "Hide" : "Show"} details for {run.jobLabel}, {day(run.runDate)}
                        {run.startedAt ? ` ${time(run.startedAt)}` : ""}
                      </span>
                    </button>
                  </td>
                  <td className="whitespace-nowrap">{day(run.runDate)}</td>
                  <td className="whitespace-nowrap">{run.startedAt ? time(run.startedAt) : <span className="text-ink/75">—</span>}</td>
                  <td className="whitespace-nowrap">
                    {run.trigger ? (triggerLabels[run.trigger] ?? humanise(run.trigger)) : <span className="text-ink/75">—</span>}
                    {run.attempts > 1 ? <span className="text-ink/70"> · run {run.attempts} that day</span> : null}
                  </td>
                  <td>
                    <StatusBadge status={run.status} prefix="Status" />
                  </td>
                  <td className="num">{run.durationMs !== null ? formatDuration(run.durationMs) : "—"}</td>
                  <td className="num">{run.counts?.updated ?? "—"}</td>
                  <td className="num">{run.counts?.created ?? "—"}</td>
                  <td className="num">{run.counts?.deleted ?? "—"}</td>
                  <td className="num">{run.counts?.flagged ?? "—"}</td>
                  <td className="num">
                    {run.counts ? <span className={run.counts.failed ? "font-semibold text-red-800" : undefined}>{run.counts.failed}</span> : "—"}
                  </td>
                </tr>
                {expanded ? (
                  <tr id={panelId} className="hover:!bg-transparent">
                    <td colSpan={COLUMNS} className="bg-paper !p-4">
                      <RunDetails run={run} />
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </TableWrap>
  );
}

function RunDetails({ run }: { run: CrudRunView }) {
  return (
    <div className="grid gap-4">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-4">
        <dt className="text-ink/70">Started</dt>
        <dd>{run.startedAt ? stamp(run.startedAt) : "—"}</dd>
        <dt className="text-ink/70">Duration</dt>
        <dd>{run.durationMs !== null ? formatDuration(run.durationMs) : "—"}</dd>
        <dt className="text-ink/70">Enrolments checked</dt>
        <dd>{run.counts?.checked ?? "—"}</dd>
        <dt className="text-ink/70">Admins emailed</dt>
        <dd>{run.alertedAt ? stamp(run.alertedAt) : run.alertError ? "Failed" : "No"}</dd>
      </dl>
      {run.error ? (
        <p className={run.status === "success" ? "" : "font-medium text-red-800"}>
          <span className="font-semibold">Reason: </span>
          {run.error}
        </p>
      ) : null}
      {run.alertError ? <p className="text-red-800">Alert email: {run.alertError}</p> : null}

      {run.courses.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="font-semibold text-navy">Courses</h3>
          <ul className="grid gap-2">
            {run.courses.map((course) => (
              <CourseLine key={course.courseId ?? course.title} course={course} />
            ))}
          </ul>
        </div>
      ) : run.id && run.status !== "missed" && run.status !== "running" ? (
        <p>{run.status === "success" ? "Nothing failed in this run." : "No course-level results were recorded for this run."}</p>
      ) : null}

      {run.otherFailures.length > 0 ? (
        <div className="grid gap-2">
          <h3 className="font-semibold text-navy">Other failures</h3>
          <FailureList items={run.otherFailures} />
        </div>
      ) : null}
    </div>
  );
}

function CourseLine({ course }: { course: RunCourseView }) {
  return (
    <li className="rounded-lg border border-line bg-white px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold">{course.title}</span>
        <StatusBadge status={course.status} prefix="Course" />
        <span className="text-ink/70">
          {course.checked !== null ? `${course.checked} enrolments checked` : null}
          {course.checked !== null && course.failed ? " · " : null}
          {course.failed ? `${course.failed} failed` : null}
        </span>
      </div>
      {course.error && course.status === "failed" ? (
        <p className="mt-1 text-red-800">
          <span className="font-semibold">Why: </span>
          {course.error}
        </p>
      ) : null}
      {course.items.length > 0 ? <FailureList items={course.items} /> : null}
    </li>
  );
}

function FailureList({ items }: { items: CrudItemView[] }) {
  return (
    <ul className="mt-1 grid gap-1">
      {items.map((item, index) => (
        <li key={index} className="grid gap-x-3 sm:grid-cols-[minmax(10rem,16rem)_1fr_auto]">
          <span className="font-medium">{item.label}</span>
          <span>{item.message}</span>
          <span className="whitespace-nowrap text-ink/75">{time(item.at)}</span>
        </li>
      ))}
    </ul>
  );
}
