import Link from "next/link";
import type { FeedbackReport } from "@/lib/feedback";
import type { RatingSummary } from "@/lib/feedback-math";
import { formatDate, todaySast } from "@/lib/format";
import { Clamped, Paged, Switcher } from "./paged";
import { ActionForm } from "./pay-form";

export type FeedbackView = "sources" | "course";

/** "All time" starts before any data the site can hold. */
const ALL_TIME_FROM = "2000-01-01";

/** Quick date ranges for the filter, ending today in South Africa (the reports read dates in SAST). */
export function sourceRanges(now = new Date()) {
  const today = todaySast(now);
  const [year, month] = today.split("-").map(Number);
  const firstOfMonth = (monthsBack: number) => new Date(Date.UTC(year, month - 1 - monthsBack, 1)).toISOString().slice(0, 10);
  return [
    { label: "This month", from: firstOfMonth(0), to: today },
    { label: "Last 3 months", from: firstOfMonth(2), to: today },
    { label: "Last 12 months", from: firstOfMonth(11), to: today },
    { label: "This year", from: `${year}-01-01`, to: today },
    { label: "All time", from: ALL_TIME_FROM, to: today },
  ];
}

const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—");
const shortDate = formatDate;

/** The Feedback tab's two views. */
export function FeedbackNav({ view, from, to }: { view: FeedbackView; from: string; to: string }) {
  const items: [FeedbackView, string][] = [
    ["sources", "Sources"],
    ["course", "Course feedback"],
  ];
  return (
    <nav aria-label="Feedback views">
      <ul className="inline-flex rounded-full border border-line bg-white p-0.5">
        {items.map(([key, label]) => (
          <li key={key}>
            <Link
              href={`/admin?tab=feedback&view=${key}&from=${from}&to=${to}`}
              aria-current={view === key ? "page" : undefined}
              className={`block rounded-full px-4 py-1.5 text-sm font-semibold no-underline ${view === key ? "bg-navy text-white" : "text-navy hover:bg-mist"}`}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** A small menu that opens below its button, without JavaScript. */
function Menu({ label, children, align = "right" }: { label: React.ReactNode; children: React.ReactNode; align?: "left" | "right" }) {
  return (
    <details name="feedback-filters" className="relative">
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded-full border border-line bg-white px-3 py-1 text-sm marker:hidden [&::-webkit-details-marker]:hidden">
        {label}
        <span aria-hidden="true" className="text-xs">
          ▾
        </span>
      </summary>
      <div className={`absolute top-full z-30 mt-1 w-max max-w-80 rounded-xl border border-line bg-white p-3 shadow-lg ${align === "right" ? "right-0" : "left-0"}`}>{children}</div>
    </details>
  );
}

/** Date range chips, with custom dates in a menu, in one row above the charts. */
export function RangeFilter({ view, from, to, hidden }: { view: FeedbackView; from: string; to: string; hidden?: Record<string, string> }) {
  const keep = new URLSearchParams(hidden ?? {}).toString();
  const ranges = sourceRanges();
  const preset = ranges.find((range) => range.from === from && range.to === to);
  return (
    <div className="flex flex-wrap items-center gap-1 text-sm">
      <nav aria-label="Date ranges" className="flex flex-wrap gap-1">
        {ranges.map((range) => (
          <Link
            key={range.label}
            href={`/admin?tab=feedback&view=${view}&from=${range.from}&to=${range.to}${keep ? `&${keep}` : ""}`}
            aria-current={range === preset ? "true" : undefined}
            className={`rounded-full border px-3 py-1 no-underline ${range === preset ? "border-navy bg-navy text-white" : "border-line bg-white"}`}
          >
            {range.label}
          </Link>
        ))}
      </nav>
      <Menu label={preset ? "Custom dates" : <span className="font-semibold text-navy">{`${from} to ${to}`}</span>}>
        <form className="flex items-end gap-2" method="get">
          <input type="hidden" name="tab" value="feedback" />
          <input type="hidden" name="view" value={view} />
          {Object.entries(hidden ?? {}).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <label className="m-0 text-xs font-semibold">
            From
            <input name="from" type="date" defaultValue={from} required className="block w-36 px-2 py-1 text-sm" />
          </label>
          <label className="m-0 text-xs font-semibold">
            To
            <input name="to" type="date" defaultValue={to} required className="block w-36 px-2 py-1 text-sm" />
          </label>
          <button type="submit" className="px-4 py-1.5 text-sm">
            Show
          </button>
        </form>
      </Menu>
    </div>
  );
}

/** Choose one course or all, as links in a menu. */
function CourseFilter({ report }: { report: FeedbackReport }) {
  if (report.courses.length < 2) return null;
  const current = report.courses.find((course) => course.id === report.courseId);
  const link = (id: string) => `/admin?tab=feedback&view=course&from=${report.from}&to=${report.to}${id ? `&course=${id}` : ""}`;
  return (
    <Menu label={<span className="max-w-48 truncate">{current ? current.title : "All courses"}</span>}>
      <ul aria-label="Courses" className="grid gap-1 text-sm">
        {[{ id: "", title: "All courses" }, ...report.courses].map((course) => (
          <li key={course.id}>
            <Link
              href={link(course.id)}
              aria-current={course.id === report.courseId ? "true" : undefined}
              className={`block rounded-lg px-2 py-1 no-underline hover:bg-mist ${course.id === report.courseId ? "font-semibold text-navy" : "text-ink"}`}
            >
              {course.title}
            </Link>
          </li>
        ))}
      </ul>
    </Menu>
  );
}

export function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-white px-4 py-2">
      <dt className="text-sm font-semibold text-ink/75">{label}</dt>
      <dd className="text-xl font-semibold text-navy tabular-nums">{value}</dd>
      {hint ? (
        <dd className="truncate text-xs text-ink/70" title={hint}>
          {hint}
        </dd>
      ) : null}
    </div>
  );
}

/** How many gave each rating: one bar per star count, 5 at the top, labelled with the count. */
function RatingBars({ title, summary }: { title: string; summary: RatingSummary }) {
  const most = Math.max(1, ...summary.counts);
  return (
    <figure className="m-0 grid gap-2">
      <figcaption className="flex items-baseline justify-between gap-2">
        <span className="text-base font-semibold text-navy">{title}</span>
        <span className="text-sm text-ink/75">
          {summary.average === null ? "No ratings yet" : `${summary.average.toFixed(1)} average, ${summary.total} ${summary.total === 1 ? "rating" : "ratings"}`}
        </span>
      </figcaption>
      <table className="w-full border-0 text-sm">
        <caption className="sr-only">{title}: number of ratings for each star count</caption>
        <tbody>
          {[5, 4, 3, 2, 1].map((star) => {
            const count = summary.counts[star - 1];
            return (
              <tr key={star} title={`${star} ${star === 1 ? "star" : "stars"}: ${count} (${percent(count, summary.total)})`} className="group">
                <th scope="row" className="w-12 border-0 py-0.5 pr-2 text-left font-normal whitespace-nowrap text-ink/75">
                  {star} <span aria-hidden="true">★</span>
                  <span className="sr-only">{star === 1 ? "star" : "stars"}</span>
                </th>
                <td className="border-0 py-0.5">
                  <span className="block h-3 rounded-full bg-mist">
                    <span
                      className="block h-3 rounded-full bg-navy group-hover:bg-deep"
                      style={{ width: `${(count / most) * 100}%`, minWidth: count ? "0.5rem" : 0 }}
                    />
                  </span>
                </td>
                <td className="w-20 border-0 py-0.5 pl-2 text-right tabular-nums">
                  {count} <span className="text-ink/75">{percent(count, summary.total)}</span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </figure>
  );
}

const Stars = ({ rating }: { rating: number | null }) =>
  rating ? (
    <span className="text-amber-500" title={`${rating} out of 5`}>
      <span aria-hidden="true">{"★".repeat(rating)}</span>
      <span className="text-ink/25" aria-hidden="true">
        {"★".repeat(5 - rating)}
      </span>
      <span className="sr-only">{rating} out of 5</span>
    </span>
  ) : null;

function CommentList({ items, label, showCourse }: { items: FeedbackReport["courseComments"]; label: string; showCourse: boolean }) {
  return (
    <Paged pageSize={6} label={label} empty="No comments in these dates.">
      {items.map((item) => (
        <li key={item.id} className="rounded-xl border border-line px-3 py-2 text-sm">
          <span className="mb-0.5 flex items-center justify-between gap-2 text-xs text-ink/70">
            <Stars rating={item.rating} />
            <span className="truncate" title={showCourse ? item.course : undefined}>
              {showCourse ? `${item.course} · ` : ""}
              {shortDate(item.at)}
            </span>
          </span>
          <Clamped text={item.text} label={`comment from ${shortDate(item.at)}`} />
        </li>
      ))}
    </Paged>
  );
}

/** The Course feedback dashboard: ratings, comments and testimonials, sized to fit the screen. */
export function CourseFeedbackPanel({ report }: { report: FeedbackReport }) {
  const asked = report.responses + report.skipped;
  const mayPublish = report.testimonials.filter((item) => item.consent).length;
  const showCourse = !report.courseId && report.courses.length > 1;
  return (
    <section aria-labelledby="feedback-heading" className="flex min-h-0 flex-1 flex-col gap-3">
      <h2 id="feedback-heading" className="sr-only">
        Course feedback
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <FeedbackNav view="course" from={report.from} to={report.to} />
        <div className="flex flex-wrap items-center gap-1">
          <RangeFilter view="course" from={report.from} to={report.to} hidden={report.courseId ? { course: report.courseId } : undefined} />
          <CourseFilter report={report} />
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Responses"
          value={String(report.responses)}
          hint={`${percent(report.responses, asked)} answered · ${report.skipped} skipped${report.awaiting ? ` · ${report.awaiting} not asked yet` : ""}`}
        />
        <Stat label="The course" value={report.course.average === null ? "—" : `${report.course.average.toFixed(1)} ★`} hint={`${report.course.total} ratings out of 5`} />
        <Stat label="CDE Academy" value={report.academy.average === null ? "—" : `${report.academy.average.toFixed(1)} ★`} hint={`${report.academy.total} ratings out of 5`} />
        <Stat label="Testimonials" value={String(report.testimonials.length)} hint={`${mayPublish} may be published with their name`} />
      </dl>

      <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-3 lg:grid-rows-[minmax(0,1fr)]">
        <div className="card grid min-h-0 content-start gap-4 overflow-y-auto !p-4">
          <RatingBars title="The course" summary={report.course} />
          <RatingBars title="CDE Academy" summary={report.academy} />
        </div>
        <div className="card flex min-h-0 flex-col !p-4">
          <Switcher title="Comments" labels={["The course", "CDE Academy"]}>
            <CommentList key="course" items={report.courseComments} label="Comments about the course" showCourse={showCourse} />
            <CommentList key="academy" items={report.academyComments} label="Comments about CDE Academy" showCourse={showCourse} />
          </Switcher>
        </div>
        <div className="card flex min-h-0 flex-col gap-2 !p-4">
          <h3 className="text-base font-semibold text-navy">Testimonials</h3>
          <Paged pageSize={6} label="Testimonials" empty="No testimonials in these dates.">
            {report.testimonials.map((item) => (
              <li key={item.id} className="rounded-xl border border-line px-3 py-2 text-sm">
                <span className="mb-0.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-navy">{item.name}</span>
                  <span className={`rounded-full px-2 py-0.5 font-semibold ${item.consent ? "bg-emerald-50 text-emerald-800" : "bg-mist text-ink/75"}`}>
                    {item.consent ? "✓ May publish" : "Don't publish"}
                  </span>
                </span>
                <Clamped text={item.text} label={`testimonial from ${item.name}`} />
                <span className="mt-0.5 block truncate text-xs text-ink/70" title={showCourse ? item.course : undefined}>
                  {showCourse ? `${item.course} · ` : ""}
                  {shortDate(item.at)}
                </span>
                <TestimonialActions id={item.id} name={item.name} consent={item.consent} />
              </li>
            ))}
          </Paged>
        </div>
      </div>
    </section>
  );
}

/** For a learner who asks: stop publishing their testimonial, or delete it. Both are recorded in the audit log. */
function TestimonialActions({ id, name, consent }: { id: string; name: string; consent: boolean }) {
  return (
    <span className="mt-1 flex flex-wrap justify-end gap-2">
      {consent ? (
        <ActionForm
          endpoint="/api/admin"
          body={{ action: "testimonial", id, testimonialChange: "withdraw-consent" }}
          label="Stop publishing"
          accessibleLabel={`Stop publishing ${name}'s testimonial`}
          pendingLabel="Saving…"
          confirm={{ title: `Stop publishing ${name}'s testimonial?`, body: "It stays here for the team, marked “Don't publish”. Take it off the website too if it's there.", confirmLabel: "Stop publishing" }}
          variant="secondary"
          compact
        />
      ) : null}
      <ActionForm
        endpoint="/api/admin"
        body={{ action: "testimonial", id, testimonialChange: "remove" }}
        label="Remove"
        accessibleLabel={`Remove ${name}'s testimonial`}
        pendingLabel="Removing…"
        confirm={{ title: `Delete ${name}'s testimonial?`, body: "It's deleted for good. Their ratings and comments stay. Take it off the website too if it's there.", confirmLabel: "Delete testimonial", destructive: true }}
        variant="secondary"
        compact
      />
    </span>
  );
}
