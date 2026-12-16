import Link from "next/link";
import { redirect } from "next/navigation";
import { ReferralGate } from "@/components/referral-gate";
import { PortalHeader, months } from "@/components/chrome";
import { ActionForm, AddToCartButton } from "@/components/pay-form";
import { RefundRequest } from "@/components/refund-request";
import { ExtendPay } from "@/components/seat-extend";
import { LmsBadge, seatDate } from "@/components/seats";
import { assertRole, billingHistory, cartCount, libraryFor, ownsDownloads, studentPortal } from "@/lib/commerce";
import { LibraryPanel } from "@/components/library";
import { BillingTable } from "@/components/billing";
import { rands } from "@/lib/format";
import { viewer } from "@/lib/http";
import { Chip, Notice, StatusBadge } from "@/components/ui";

export const metadata = { title: "Student portal" };

export const dynamic = "force-dynamic";

type Data = Awaited<ReturnType<typeof studentPortal>>;

export default async function StudentPage({ searchParams }: { searchParams: Promise<{ notice?: string; paid?: string; tab?: string; invoiceError?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  if (!user.roles.includes("student")) redirect(user.mfaHeld.includes("student") ? "/mfa?next=/student" : "/choose-portal");
  assertRole(user, "student");
  const query = await searchParams;
  // The Library tab shows once they own a download.
  const hasLibrary = await ownsDownloads(user.id);
  const hiddenTabs = hasLibrary ? [] : ["library"];
  if (query.tab === "library" && hasLibrary) {
    const items = await libraryFor(user);
    return (
      <>
        <PortalHeader title="Student portal" name={user.name} roles={user.roles} portal="student" active="library" cartCount={await cartCount(user, undefined)} />
        <ReferralGate />
        <main id="main" className="mx-auto grid max-w-6xl gap-4 px-4 py-8">
          <LibraryPanel items={items} />
        </main>
      </>
    );
  }
  const tab = query.tab === "courses" ? "courses" : query.tab === "billing" ? "billing" : "my-courses";
  const data = await studentPortal(user);
  return (
    <>
      <PortalHeader
        title="Student portal"
        name={data.name}
        roles={data.roles}
        portal="student"
        active={tab}
        hiddenTabs={hiddenTabs}
        cartCount={await cartCount(user, undefined)}
      />
      <ReferralGate />
      <main id="main" className="mx-auto grid max-w-6xl gap-4 px-4 py-8">
        {query.notice ? <Notice>{query.notice}</Notice> : null}
        {query.paid ? <Notice tone="success">Payment received. If the course is still being prepared, refresh in a moment.</Notice> : null}
        {tab === "my-courses" ? <MyCourses data={data} /> : null}
        {tab === "courses" ? <AvailableCourses data={data} /> : null}
        {tab === "billing" ? (
          <section id="billing" className="card grid gap-4">
            <div>
              <h2 className="text-xl font-semibold text-navy">Billing</h2>
              <p className="text-sm text-ink/75">
                Courses and extensions you paid for yourself, and any refunds we&apos;ve paid back. Seats from an organisation are billed to the
                organisation, so they aren&apos;t listed here.
              </p>
            </div>
            {query.invoiceError ? <Notice tone="error">{query.invoiceError}</Notice> : null}
            <BillingTable rows={await billingHistory({ userId: user.id })} emptyText="You haven't paid for anything yourself yet." />
          </section>
        ) : null}
      </main>
    </>
  );
}

/** One card per seat the student holds, whether they bought it or an organisation gave it to them. */
function MyCourses({ data }: { data: Data }) {
  if (data.enrolments.length === 0) {
    return (
      <div className="card grid justify-items-start gap-4">
        <p>You do not have a seat on a course yet.</p>
        <Link className="btn no-underline" href="?tab=courses">
          Browse courses
        </Link>
      </div>
    );
  }
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {data.enrolments.map((enrolment) => {
        const progress = Math.min(100, Math.max(0, enrolment.liveProgress));
        const fromOrg = enrolment.source === "org_seat";
        return (
          <article key={enrolment.id} className="card grid content-start gap-4">
            <header className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold text-navy">{enrolment.courseTitle}</h2>
                <p className="text-sm text-ink/75">{fromOrg ? `Seat from ${enrolment.organisationName || "your organisation"}` : "Bought by you"}</p>
              </div>
              <LmsBadge status={enrolment.lms} />
            </header>

            <div>
              <div className="flex justify-between text-sm">
                <span>Progress</span>
                <span className="font-semibold">{enrolment.liveProgress}%</span>
              </div>
              <div
                className="mt-1 h-2 overflow-hidden rounded-full bg-mist"
                role="progressbar"
                aria-label={`Progress on ${enrolment.courseTitle}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress}
              >
                <div className="h-full rounded-full bg-blue" style={{ width: `${progress}%` }} />
              </div>
            </div>

            <p className="flex flex-wrap items-center gap-3 text-sm">
              <StatusBadge status={enrolment.revokeReason ?? enrolment.lmsAccess} prefix="Access" />
              <span>
                {new Date(enrolment.accessEndsAt).getTime() > Date.now() ? "Access until" : "Access ended"} {seatDate(enrolment.accessEndsAt)}
              </span>
            </p>

            {enrolment.preparing ? <p>Payment was received and access is being prepared.</p> : null}
            {enrolment.lmsAccess === "open" && !enrolment.preparing && !enrolment.revokeReason ? (
              <a className="btn w-fit no-underline" href={`/api/lms/open?enrolment=${enrolment.id}`}>
                Open course
              </a>
            ) : null}

            {enrolment.canExtend ? (
              <div className="grid gap-2 border-t border-line pt-4">
                <p className="text-sm">Extend your access for {rands(enrolment.extensionPriceCents)} a month. The months are added to the date your access ends, or to today if it has already ended
                  {enrolment.lapsedExtensionFeeCents ? `, which adds a once-off ${rands(enrolment.lapsedExtensionFeeCents)} admin fee` : ""}.</p>
                <ExtendPay
                  id={enrolment.id}
                  learner={data.name}
                  line={{ lineType: "individual_extension", courseSlug: enrolment.courseSlug, enrolmentIds: [enrolment.id] }}
                  monthPriceCents={enrolment.extensionPriceCents}
                  lapsedFeeCents={enrolment.lapsedExtensionFeeCents}
                  defaultMonths={enrolment.additionalMonths}
                  endsAt={enrolment.accessEndsAt}
                  align="start"
                />
              </div>
            ) : enrolment.canRequestExtension ? (
              <div className="grid gap-2 border-t border-line pt-4">
                <p className="text-sm">Need more time? We will email {enrolment.organisationName || "your organisation"}&rsquo;s admins to ask them to extend your seat.</p>
                <ActionForm
                  endpoint="/api/student"
                  body={{ action: "request-extension", enrolmentId: enrolment.id }}
                  label="Request extension"
                  pendingLabel="Sending…"
                  confirm={{ title: "Ask for more time?", body: `We'll email ${enrolment.organisationName || "your organisation"}'s admins to ask for more time on this course.`, confirmLabel: "Send request" }}
                  variant="secondary"
                  compact
                />
              </div>
            ) : null}

            {enrolment.canRefund ? (
              <div>
                <RefundRequest enrolmentId={enrolment.id} courseTitle={enrolment.courseTitle} />
              </div>
            ) : enrolment.refundLimitPercent !== null && enrolment.refundLimitPercent < 100 && progress < 100 ? (
              <p className="text-sm text-ink/75">A refund can&apos;t be requested once you&apos;ve completed more than {enrolment.refundLimitPercent}% of a course.</p>
            ) : null}
            {enrolment.refundStatus ? (
              <p className="flex items-center gap-2 text-sm">
                Refund <StatusBadge status={enrolment.refundStatus} prefix="Refund" />
              </p>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}

/** Published courses this student has no seat on (a refunded one counts as none), to buy as an individual. */
function AvailableCourses({ data }: { data: Data }) {
  return (
    <>
      {!data.emailConfirmed ? <Notice>Confirm your email before paying. Use the link we sent you.</Notice> : null}
      {data.available.length === 0 ? (
        <div className="card grid justify-items-start gap-4">
          <p>You already have a seat on every course we offer.</p>
          <Link className="btn secondary no-underline" href="?tab=my-courses">
            Go to my courses
          </Link>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {data.available.map((course) => (
            <article key={course.slug} className="card grid content-start gap-4">
              <header>
                <h2 className="text-xl font-semibold text-navy">{course.title}</h2>
                {course.summary ? <p className="mt-2 text-ink/85">{course.summary}</p> : null}
              </header>
              <div className="flex flex-wrap gap-2">
                <Chip>{months(course.accessMonths)} access</Chip>
                {course.cpdPoints ? <Chip>{course.cpdPoints} CPD points</Chip> : null}
                <Chip>Extensions {rands(course.extensionPriceCents)} / month</Chip>
              </div>
              <p className="text-2xl font-semibold text-navy">{rands(course.individualPriceCents)}</p>
              <div className="flex flex-wrap items-start gap-3 border-t border-line pt-4">
                <AddToCartButton line={{ lineType: "enrolment", courseSlug: course.slug }} accessibleLabel={`Add ${course.title} to your cart`} />
                <Link className="btn secondary no-underline" href={`/courses/${course.slug}`}>
                  Course details
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
