import Link from "next/link";
import type { SourcesReport } from "@/lib/referrals";
import { TableWrap } from "./ui";

const rands = (cents: number) => `R${Math.round(cents / 100).toLocaleString("en-ZA")}`;
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-ZA", { month: "short", year: "numeric", timeZone: "UTC" });

function iso(date: Date) {
  return date.toISOString().slice(0, 10);
}

/** Quick date ranges for the filter. */
export function sourceRanges(today = new Date()) {
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  return [
    { label: "This month", from: iso(new Date(Date.UTC(year, month, 1))), to: iso(today) },
    { label: "Last 3 months", from: iso(new Date(Date.UTC(year, month - 2, 1))), to: iso(today) },
    { label: "Last 12 months", from: iso(new Date(Date.UTC(year, month - 11, 1))), to: iso(today) },
    { label: "This year", from: `${year}-01-01`, to: iso(today) },
    { label: "All time", from: "2024-01-01", to: iso(today) },
  ];
}

export function SourcesPanel({ report }: { report: SourcesReport }) {
  const customers = report.rows.reduce((sum, row) => sum + row.customers, 0);
  const revenue = report.rows.reduce((sum, row) => sum + row.revenueCents, 0);
  const most = Math.max(1, ...report.rows.map((row) => row.signups));
  const query = `from=${report.from}&to=${report.to}`;
  return (
    <section className="card grid gap-6" aria-labelledby="sources-heading">
      <div className="grid gap-1">
        <h2 id="sources-heading" className="text-xl font-semibold text-navy">
          How people heard about us
        </h2>
        <p className="text-ink/75">
          People who signed up in the chosen dates, by their answer to &ldquo;How did you hear about us?&rdquo;, and what they went on to do.
          Payments count all their paid orders less refunds. Test accounts are left out. Change the answers in your{" "}
          <Link href="/profile?section=admin">profile&apos;s admin section</Link>.
        </p>
      </div>

      <form className="flex flex-wrap items-end gap-3" method="get">
        <input type="hidden" name="tab" value="sources" />
        <div>
          <label htmlFor="sources-from">From</label>
          <input id="sources-from" name="from" type="date" defaultValue={report.from} required />
        </div>
        <div>
          <label htmlFor="sources-to">To</label>
          <input id="sources-to" name="to" type="date" defaultValue={report.to} required />
        </div>
        <button type="submit">Show</button>
        <a className="btn secondary no-underline" href={`/api/admin/sources?${query}`} download>
          Download CSV
        </a>
      </form>
      <nav aria-label="Date ranges" className="-mt-3 flex flex-wrap gap-2 text-sm">
        {sourceRanges().map((range) => {
          const current = range.from === report.from && range.to === report.to;
          return (
            <Link
              key={range.label}
              href={`/admin?tab=sources&from=${range.from}&to=${range.to}`}
              aria-current={current ? "true" : undefined}
              className={`rounded-full border px-3 py-1 no-underline ${current ? "border-navy bg-navy text-white" : "border-line"}`}
            >
              {range.label}
            </Link>
          );
        })}
      </nav>

      <dl className="grid gap-3 sm:grid-cols-4">
        <Stat label="Signups" value={String(report.totalSignups)} />
        <Stat label="Answered the question" value={percent(report.answered, report.totalSignups)} hint={`${report.answered} people`} />
        <Stat label="Became paying customers" value={String(customers)} hint={`${percent(customers, report.totalSignups)} of signups`} />
        <Stat label="Paid, less refunds" value={rands(revenue)} />
      </dl>

      {report.totalSignups === 0 ? (
        <p className="rounded-xl bg-mist px-4 py-3">Nobody signed up in these dates.</p>
      ) : (
        <>
          <TableWrap label="Signups by source">
            <table>
              <thead>
                <tr>
                  <th scope="col">Answer</th>
                  <th scope="col" className="num">Signups</th>
                  <th scope="col">Share</th>
                  <th scope="col" className="num">Paying customers</th>
                  <th scope="col" className="num">Conversion</th>
                  <th scope="col" className="num">Paid, less refunds</th>
                  <th scope="col" className="num">Per signup</th>
                  <th scope="col" className="num">Completed a course</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((row) => (
                  <tr key={row.key}>
                    <th scope="row" className="font-medium normal-case">
                      {row.label}
                      {row.removed ? <span className="block text-xs font-normal text-ink/70">No longer offered</span> : null}
                    </th>
                    <td className="num">{row.signups}</td>
                    <td className="min-w-40">
                      <span className="flex items-center gap-2">
                        <span aria-hidden="true" className="h-2.5 rounded-full bg-navy" style={{ width: `${(row.signups / most) * 6}rem`, minWidth: row.signups ? "0.25rem" : 0 }} />
                        <span className="text-sm">{percent(row.signups, report.totalSignups)}</span>
                      </span>
                    </td>
                    <td className="num">{row.customers}</td>
                    <td className="num">{percent(row.customers, row.signups)}</td>
                    <td className="num">{rands(row.revenueCents)}</td>
                    <td className="num">{row.signups ? rands(row.revenueCents / row.signups) : "—"}</td>
                    <td className="num">
                      {row.completers} <span className="text-ink/75">({percent(row.completers, row.signups)})</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>

          <div className="grid gap-2">
            <h3 className="text-lg font-semibold text-navy">Signups by month</h3>
            <TableWrap label="Signups by month and source">
              <table className="compact">
                <thead>
                  <tr>
                    <th scope="col">Month</th>
                    {report.rows.map((row) => (
                      <th key={row.key} scope="col" className="num !whitespace-normal">
                        {row.label}
                      </th>
                    ))}
                    <th scope="col" className="num">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {report.months.map(({ month, counts }) => (
                    <tr key={month}>
                      <th scope="row" className="normal-case">{monthName(month)}</th>
                      {report.rows.map((row) => (
                        <td key={row.key} className="num">{counts[row.key] ?? 0}</td>
                      ))}
                      <td className="num font-semibold">{Object.values(counts).reduce((sum, count) => sum + count, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </div>
        </>
      )}

      <div className="grid gap-2">
        <h3 className="text-lg font-semibold text-navy">What people wrote</h3>
        {report.details.length ? (
          <ul className="divide-y divide-line rounded-xl border border-line">
            {report.details.map((item, index) => (
              <li key={index} className="flex flex-wrap justify-between gap-3 px-4 py-2">
                <span>
                  <span className="text-sm font-semibold text-ink/70">{item.label}: </span>
                  {item.detail}
                </span>
                <span className="text-sm text-ink/75">{new Date(item.at).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" })}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-ink/75">Nobody added details in these dates. Answers like Other ask for them, which helps spot new answers worth adding.</p>
        )}
      </div>
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-paper px-4 py-3">
      <dt className="text-sm font-semibold text-ink/75">{label}</dt>
      <dd className="text-2xl font-semibold text-navy tabular-nums">{value}</dd>
      {hint ? <dd className="text-sm text-ink/70">{hint}</dd> : null}
    </div>
  );
}
