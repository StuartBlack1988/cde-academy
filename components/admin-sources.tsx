import Link from "next/link";
import type { SourcesReport } from "@/lib/referrals";
import { FeedbackNav, RangeFilter, Stat } from "./admin-feedback";
import { Paged } from "./paged";

export { sourceRanges } from "./admin-feedback";

const rands = (cents: number) => `R${Math.round(cents / 100).toLocaleString("en-ZA")}`;
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");
const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-ZA", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });

/** Signups per month: one bar each, with the split by answer on hover and in the table for screen readers. */
function MonthBars({ report }: { report: SourcesReport }) {
  const totals = report.months.map(({ month, counts }) => ({
    month,
    counts,
    total: Object.values(counts).reduce((a, b) => a + b, 0),
  }));
  const most = Math.max(1, ...totals.map((item) => item.total));
  const labelEvery = Math.ceil(totals.length / 8);
  return (
    <figure className="m-0 flex min-h-0 flex-col gap-2">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-base font-semibold text-navy">Signups by month</span>
        <span className="text-xs text-ink/70">Most in a month: {most}</span>
      </figcaption>
      {totals.length ? (
        <div aria-hidden="true" className="flex h-28 items-end gap-0.5 border-b border-line">
          {totals.map((item) => (
            <div key={item.month} className="group relative flex h-full flex-1 items-end">
              <div
                className="w-full rounded-t bg-navy group-hover:bg-deep"
                style={{
                  height: `${(item.total / most) * 100}%`,
                  minHeight: item.total ? 3 : 0,
                }}
              />
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden w-max max-w-56 -translate-x-1/2 rounded-lg bg-deep px-3 py-2 text-xs text-white shadow-lg group-hover:block">
                <strong className="block">
                  {monthName(item.month)}: {item.total}
                </strong>
                {report.rows
                  .filter((row) => item.counts[row.key])
                  .map((row) => (
                    <span key={row.key} className="block">
                      {row.label}: {item.counts[row.key]}
                    </span>
                  ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      <div aria-hidden="true" className="flex gap-0.5 text-[0.65rem] text-ink/70">
        {totals.map((item, index) => (
          <span key={item.month} className="flex-1 text-center whitespace-nowrap">
            {index % labelEvery === 0 ? monthName(item.month) : ""}
          </span>
        ))}
      </div>
      <div className="sr-only">
        <table>
          <caption>Signups by month and answer</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              {report.rows.map((row) => (
                <th key={row.key} scope="col">
                  {row.label}
                </th>
              ))}
              <th scope="col">Total</th>
            </tr>
          </thead>
          <tbody>
            {totals.map((item) => (
              <tr key={item.month}>
                <th scope="row">{monthName(item.month)}</th>
                {report.rows.map((row) => (
                  <td key={row.key}>{item.counts[row.key] ?? 0}</td>
                ))}
                <td>{item.total}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

/** How people heard about us, and what they went on to do, sized to fit the screen. */
export function SourcesPanel({ report }: { report: SourcesReport }) {
  const customers = report.rows.reduce((sum, row) => sum + row.customers, 0);
  const revenue = report.rows.reduce((sum, row) => sum + row.revenueCents, 0);
  const most = Math.max(1, ...report.rows.map((row) => row.signups));
  return (
    <section aria-labelledby="sources-heading" className="flex min-h-0 flex-1 flex-col gap-3">
      <h2 id="sources-heading" className="sr-only">
        How people heard about us
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FeedbackNav view="sources" from={report.from} to={report.to} />
        <div className="flex flex-wrap items-center gap-1">
          <RangeFilter view="sources" from={report.from} to={report.to} />
          <a className="btn secondary px-3 py-1 text-sm no-underline" href={`/api/admin/sources?from=${report.from}&to=${report.to}`} download>
            Download CSV
          </a>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Signups" value={String(report.totalSignups)} hint="Test accounts left out" />
        <Stat label="Answered the question" value={percent(report.answered, report.totalSignups)} hint={`${report.answered} people`} />
        <Stat label="Became paying customers" value={String(customers)} hint={`${percent(customers, report.totalSignups)} of signups`} />
        <Stat label="Paid, less refunds" value={rands(revenue)} hint="All their paid orders, less refunds" />
      </dl>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,2fr)] xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
        <div className="card flex min-h-0 min-w-0 flex-col gap-2 !p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-base font-semibold text-navy">By answer to &ldquo;How did you hear about us?&rdquo;</h3>
            <Link href="/profile?section=admin" className="text-sm">
              Change the answers
            </Link>
          </div>
          {report.totalSignups === 0 ? (
            <p className="rounded-xl bg-mist px-4 py-3">Nobody signed up in these dates.</p>
          ) : (
            // Headers and answers wrap and the columns share the card's width, so the table never scrolls sideways.
            <div className="min-h-0 overflow-x-hidden overflow-y-auto">
              <table className="compact w-full [&_th]:whitespace-normal [&_thead_th]:tracking-normal [&_thead_th]:max-sm:normal-case [&_td]:max-sm:px-1 [&_th]:max-sm:px-1">
                <thead>
                  <tr>
                    <th scope="col">Answer</th>
                    <th scope="col">Signups</th>
                    <th scope="col" className="num">
                      Paying
                    </th>
                    <th scope="col" className="num max-sm:hidden">
                      Conversion
                    </th>
                    <th scope="col" className="num">
                      Paid, less refunds
                    </th>
                    <th scope="col" className="num">
                      Completed
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => (
                    <tr key={row.key}>
                      <th scope="row" className="font-medium break-words normal-case">
                        {row.label}
                        {row.removed ? <span className="block text-xs font-normal text-ink/70">No longer offered</span> : null}
                      </th>
                      <td className="w-[24%]">
                        <span className="flex items-center gap-2" title={`${row.signups} signups, ${percent(row.signups, report.totalSignups)} of all`}>
                          <span className="w-6 shrink-0 text-right tabular-nums">{row.signups}</span>
                          <span aria-hidden="true" className="h-2.5 min-w-0 flex-1 rounded-full bg-mist max-sm:hidden">
                            <span
                              className="block h-2.5 rounded-full bg-navy"
                              style={{
                                width: `${(row.signups / most) * 100}%`,
                                minWidth: row.signups ? "0.25rem" : 0,
                              }}
                            />
                          </span>
                          <span className="w-9 shrink-0 text-right text-xs text-ink/75 max-sm:hidden">{percent(row.signups, report.totalSignups)}</span>
                        </span>
                      </td>
                      <td className="num">{row.customers}</td>
                      <td className="num max-sm:hidden">{percent(row.customers, row.signups)}</td>
                      <td className="num">{rands(row.revenueCents)}</td>
                      <td className="num">
                        {row.completers} <span className="text-xs text-ink/75 max-sm:hidden">({percent(row.completers, row.signups)})</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="grid min-h-0 min-w-0 gap-3 lg:grid-rows-[auto_minmax(0,1fr)]">
          <div className="card !p-4">
            <MonthBars report={report} />
          </div>
          <div className="card flex min-h-0 flex-col gap-2 !p-4">
            <h3 className="text-base font-semibold text-navy">What people wrote</h3>
            <Paged
              pageSize={6}
              label="What people wrote"
              empty="Nobody added details in these dates. Answers like Other ask for them, which helps spot new answers worth adding."
            >
              {report.details.map((item, index) => (
                <li key={index} className="rounded-xl border border-line px-3 py-2 text-sm">
                  <span className="flex flex-wrap justify-between gap-2 text-xs text-ink/70">
                    <span className="font-semibold">{item.label}</span>
                    <span>
                      {new Date(item.at).toLocaleDateString("en-ZA", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                    </span>
                  </span>
                  {item.detail}
                </li>
              ))}
            </Paged>
          </div>
        </div>
      </div>
    </section>
  );
}
