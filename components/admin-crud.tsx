import { ActionForm } from "@/components/pay-form";
import { CrudRuns } from "@/components/admin-crud-runs";
import { TableWrap } from "@/components/ui";
import type { CrudRunView, DriftView } from "@/lib/crud";
import { formatStamp as stamp } from "@/lib/format";

export function CrudPanel({
  runs,
  running,
  openRunId,
}: {
  runs: CrudRunView[];
  running: boolean;
  /** The run to show opened, e.g. from the link in a failure email. */
  openRunId?: string;
}) {
  return (
    <>
      <section className="card grid gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-navy">CRUD</h2>
            <p className="text-sm text-ink/75">
              Jobs that pull data in from other systems. TalentLMS Sync runs every night at midnight (SAST) and pulls progress, completions and
              enrolments for every course. Every run has its own line; select one to see each course and why it failed. Admins are emailed when a run
              fails.
            </p>
          </div>
          {running ? (
            <p className="text-sm font-medium text-navy">TalentLMS Sync is running…</p>
          ) : (
            <ActionForm endpoint="/api/admin" body={{ action: "crud-run" }} label="Run TalentLMS Sync now" pendingLabel="Starting…" compact />
          )}
        </div>
        {runs.length === 0 ? <p>No runs yet. The first one runs tonight at midnight, or use Run now.</p> : <CrudRuns runs={runs} openRunId={openRunId} />}
      </section>
    </>
  );
}

/** Admin Seats tab: learners on a TalentLMS course who have no enrolment here. Found by the nightly TalentLMS Sync. */
export function DriftPanel({ drift }: { drift: DriftView[] }) {
  return (
    <section className="card grid gap-4">
      <div>
        <h2 className="text-xl font-semibold text-navy">In TalentLMS without an enrolment</h2>
        <p className="text-sm text-ink/75">
          Learners on a TalentLMS course who have no enrolment here, so they were not paid for through this site. The sync never enrols or removes them
          itself. Remove them in TalentLMS, or enrol them here. The nightly TalentLMS Sync (System tab) finds them, and they leave this list
          once a sync no longer does.
        </p>
      </div>
      {drift.length === 0 ? (
        <p>None found.</p>
      ) : (
        <TableWrap label="TalentLMS learners without an enrolment">
          <table className="compact">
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
                  <td>{row.name || <span className="text-ink/75">Unknown</span>}</td>
                  <td className="font-mono">{row.talentlmsUserId}</td>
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
  );
}
