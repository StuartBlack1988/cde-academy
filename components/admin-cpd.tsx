import type { CpdRow } from "@/lib/cpd";
import { TableWrap } from "./ui";

const when = (value: string) =>
  new Date(value).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Johannesburg" });

/** Course completions for the weekly HPCSA CEU submission, with each learner's registration numbers. */
export function CpdPanel({ rows, from, to }: { rows: CpdRow[]; from: string; to: string }) {
  const withHpcsa = rows.filter((row) => row.hpcsaNumber).length;
  return (
    <section className="card grid gap-5" aria-labelledby="cpd-heading">
      <div className="grid gap-1">
        <h2 id="cpd-heading" className="text-xl font-semibold text-navy">
          CPD completions
        </h2>
        <p className="text-ink/75">
          Learners who completed a course in the chosen dates, for the weekly HPCSA submission. Learners without an HPCSA number were emailed how to
          add it; nurses apply for their own points with the details in their completion email. Downloads are recorded in the audit log.
        </p>
      </div>
      <form className="flex flex-wrap items-end gap-3" method="get">
        <input type="hidden" name="tab" value="cpd" />
        <div>
          <label htmlFor="cpd-from">From</label>
          <input id="cpd-from" name="from" type="date" defaultValue={from} required />
        </div>
        <div>
          <label htmlFor="cpd-to">To</label>
          <input id="cpd-to" name="to" type="date" defaultValue={to} required />
        </div>
        <button type="submit">Show</button>
        <a className="btn secondary no-underline" href={`/api/admin/cpd?from=${from}&to=${to}`} download>
          Download CSV
        </a>
      </form>
      <p role="status">
        {rows.length} {rows.length === 1 ? "completion" : "completions"}, {withHpcsa} with an HPCSA number.
      </p>
      {rows.length ? (
        <TableWrap label="CPD completions">
          <table className="compact">
            <thead>
              <tr>
                <th>Completed</th>
                <th>Learner</th>
                <th>HPCSA number</th>
                <th>Nursing Council number</th>
                <th>Course</th>
                <th className="text-right">CEUs</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.enrolmentId}>
                  <td className="whitespace-nowrap">{when(row.completedAt)}</td>
                  <td>
                    <span className="block font-medium text-navy">{row.name}</span>
                    <span className="block break-all text-sm text-ink/75">{row.email}</span>
                  </td>
                  <td>{row.hpcsaNumber || <span className="text-ink/60">None given</span>}</td>
                  <td>{row.nursingNumber || <span className="text-ink/60">None given</span>}</td>
                  <td>{row.courseTitle}</td>
                  <td className="text-right">{row.cpdPoints}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      ) : null}
    </section>
  );
}
