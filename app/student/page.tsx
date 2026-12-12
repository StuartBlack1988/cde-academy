import Link from "next/link";
import { redirect } from "next/navigation";
import { PortalHeader, rands } from "@/components/chrome";
import { ActionForm, PayButton } from "@/components/pay-form";
import { assertRole, studentPortal } from "@/lib/commerce";
import { viewer } from "@/lib/http";
import { Notice, StatusBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function StudentPage({ searchParams }: { searchParams: Promise<{ notice?: string; paid?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  if (!user.roles.includes("student")) redirect("/choose-portal");
  assertRole(user, "student");
  const query = await searchParams;
  const data = await studentPortal(user);
  return (
    <>
      <PortalHeader title="Student portal" name={data.name} roles={data.roles} portal="student" />
      <main id="main" className="mx-auto max-w-6xl px-4 py-8">
        <div id="courses" className="grid gap-4">
        {query.notice ? <Notice>{query.notice}</Notice> : null}
        {query.paid ? <Notice tone="success">Payment received. If the course is still being prepared, refresh in a moment.</Notice> : null}
        {data.enrolments.length === 0 ? (
          <div className="card">
            <p>You are not enrolled on a course yet.</p>
            <Link className="btn mt-4 no-underline" href="/">
              View courses
            </Link>
          </div>
        ) : (
          data.enrolments.map((enrolment) => (
            <article key={enrolment.id} className="card grid gap-3">
              <h2 className="text-xl font-semibold text-navy">{enrolment.courseTitle}</h2>
              <p>Progress {enrolment.progress}%</p>
              <p className="flex flex-wrap items-center gap-3">
                <StatusBadge status={enrolment.revokeReason ?? enrolment.lmsAccess} prefix="Access" />
                <span>Access until {new Date(enrolment.accessEndsAt).toLocaleDateString("en-ZA")}</span>
              </p>
              {enrolment.preparing ? <p>Payment was received and access is being prepared.</p> : null}
              {enrolment.lmsAccess === "open" && !enrolment.preparing && !enrolment.revokeReason ? (
                <a className="btn w-fit no-underline" href={`/api/lms/open?enrolment=${enrolment.id}`}>
                  Open course
                </a>
              ) : null}
              {enrolment.canExtend ? (
                <div>
                  <p className="mb-2">Extend by one month for {rands(enrolment.extensionPriceCents)}.</p>
                  <PayButton
                    label="Pay for one more month"
                    endpoint="/api/student"
                    body={{ action: "extend", enrolmentId: enrolment.id, courseSlug: enrolment.courseSlug, months: 1 }}
                  />
                </div>
              ) : null}
              {enrolment.canRefund ? (
                <ActionForm
                  endpoint="/api/student"
                  body={{ action: "refund", enrolmentId: enrolment.id }}
                  label={`Request a refund of ${rands(enrolment.refundAmountCents)}`}
                  confirmText="Request this refund? An admin still has to process it."
                  pendingLabel="Sending…"
                  variant="secondary"
                />
              ) : null}
              {enrolment.refundStatus ? (
                <p className="flex items-center gap-2">
                  Refund <StatusBadge status={enrolment.refundStatus} prefix="Refund" />
                </p>
              ) : null}
            </article>
          ))
        )}
        </div>
      </main>
    </>
  );
}
