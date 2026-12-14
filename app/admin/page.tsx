import Link from "next/link";
import { redirect } from "next/navigation";
import { ReferralGate } from "@/components/referral-gate";
import { PortalHeader, labels, rands } from "@/components/chrome";
import { CoursesPanel, type AdminCourse } from "@/components/admin-courses";
import { ActionForm } from "@/components/pay-form";
import { FreeExtension } from "@/components/admin-seats";
import { CrudPanel } from "@/components/admin-crud";
import { InviteUser } from "@/components/admin-invite";
import { SourcesPanel, sourceRanges } from "@/components/admin-sources";
import { crudOverview } from "@/lib/crud";
import { sourcesReport } from "@/lib/referrals";
import { adminHome, adminRefunds, adminSeats, adminUserDetail, type AdminRefund, type AdminSeat } from "@/lib/commerce";
import { viewer } from "@/lib/http";
import { Completion, LmsBadge, seatDate } from "@/components/seats";
import { Notice, StatusBadge, TableWrap, humanise } from "@/components/ui";

export const dynamic = "force-dynamic";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string; xero?: string; run?: string; user?: string; from?: string; to?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  if (!user.roles.includes("admin")) redirect("/choose-portal");
  const query = await searchParams;
  const tab = query.tab ?? "courses";
  const editing = tab === "users" && query.user && uuid.test(query.user) ? query.user : null;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const defaultRange = sourceRanges()[2];
  const from = query.from && day.test(query.from) ? query.from : defaultRange.from;
  const to = query.to && day.test(query.to) ? query.to : defaultRange.to;
  const [data, seats, crud, person, refunds, sources] = await Promise.all([
    adminHome(),
    tab === "seats" ? adminSeats() : Promise.resolve([] as AdminSeat[]),
    tab === "crud" ? crudOverview() : Promise.resolve(null),
    editing ? adminUserDetail(editing) : Promise.resolve(null),
    tab === "refunds" ? adminRefunds() : Promise.resolve([] as AdminRefund[]),
    tab === "sources" ? sourcesReport(from <= to ? from : to, from <= to ? to : from) : Promise.resolve(null),
  ]);
  const courses = data.courses as AdminCourse[];
  return (
    <>
      <PortalHeader title="Admin portal" name={user.name} roles={user.roles} portal="admin" active={tab} />
      <ReferralGate />
      <main id="main" className="mx-auto grid max-w-6xl gap-4 px-4 py-8">
        {query.xero ? <Notice tone="success">Xero is connected. VAT follows that organisation.</Notice> : null}
        {tab === "courses" ? <CoursesPanel courses={courses} /> : null}
        {tab === "orders" ? (
          <section className="card">
            <h2 className="mb-4 text-xl font-semibold text-navy">Orders</h2>
            <TableWrap label="Orders">
            <table>
              <thead>
                <tr>
                  <th>Type</th>
                  <th className="num">Amount</th>
                  <th>Payment</th>
                  <th>Access</th>
                  <th>Invoice</th>
                </tr>
              </thead>
              <tbody>
                {(data.orders as { id: string; type: string; amount_cents: number; status: string; provision_status: string; invoice_status: string; xero_invoice_id: string | null }[]).map((order) => (
                  <tr key={order.id}>
                    <td>{humanise(order.type)}</td>
                    <td className="num">{rands(order.amount_cents)}</td>
                    <td><StatusBadge status={order.status} prefix="Payment" /></td>
                    <td><StatusBadge status={order.provision_status} prefix="Access" /></td>
                    <td>{order.xero_invoice_id ? <span className="font-mono text-sm">{order.xero_invoice_id}</span> : <StatusBadge status={order.invoice_status} prefix="Invoice" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </TableWrap>
            <h3 className="mt-6 font-semibold">Extend a seat hold</h3>
            {(data.pools as { id: string; hold_until: string; seats_left: number }[]).map((pool) => (
              <p key={pool.id}>
                {pool.id.slice(0, 8)} · {pool.seats_left} left · until {new Date(pool.hold_until).toLocaleDateString("en-ZA")}
              </p>
            ))}
            <ActionForm endpoint="/api/admin" body={{ action: "hold" }} label="Extend hold" resetOnSuccess>
              <Field scope="hold" name="poolId" label="Seat pool id" />
              <Field scope="hold" name="months" label="Extra months" defaultValue="1" />
            </ActionForm>
          </section>
        ) : null}
        {tab === "seats" ? <SeatsPanel seats={seats} /> : null}
        {crud ? <CrudPanel {...crud} openRunId={query.run} /> : null}
        {tab === "refunds" ? <RefundsPanel refunds={refunds} /> : null}
        {tab === "sources" && sources ? <SourcesPanel report={sources} /> : null}
        {tab === "users" && editing ? <UserEdit detail={person} /> : null}
        {tab === "users" && !editing ? (
          <section className="card grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold text-navy">Users</h2>
              <InviteUser />
            </div>
            <TableWrap label="Users">
              <table className="compact">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Username</th>
                    <th>User type</th>
                    <th>Email</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.people.map((person) => (
                    <tr key={person.id}>
                      <td>{person.name}</td>
                      <td>{person.username}</td>
                      <td>{person.roles.map((role) => labels[role] ?? humanise(role)).join(", ")}</td>
                      <td className="break-all">{person.email}</td>
                      <td className="text-right">
                        <Link href={`?tab=users&user=${person.id}`} className="btn secondary no-underline">
                          Edit<span className="sr-only"> {person.name}</span>
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          </section>
        ) : null}
        {tab === "settings" ? (
          <section className="card grid gap-4">
            <h2 className="text-xl font-semibold text-navy">Settings</h2>
            <p>There is no VAT switch. Xero reports whether the organisation is registered. {data.xero ? (data.xero.pays_tax ? "Xero says this organisation is registered for VAT." : "Xero says this organisation is not registered for VAT.") : "Xero is not connected yet."}</p>
            <a className="btn w-fit no-underline" href="/api/admin/xero">
              Connect Xero
            </a>
            <ActionForm endpoint="/api/admin" body={{ action: "settings" }} label="Save settings">
              <Field scope="settings" name="seatHoldMonths" label="Seat hold in months" defaultValue={String(data.settings.seat_hold_months)} />
              <Field scope="settings" name="clearingCode" label="Payfast clearing account code" defaultValue={data.settings.xero_clearing_account_code} />
              {Array.isArray(data.xero?.tax_rates) && (data.xero?.tax_rates as { name: string; taxType: string }[]).length > 0 ? (
                <div>
                  <label htmlFor="salesTaxType">Sales tax rate from Xero</label>
                  <select id="salesTaxType" name="salesTaxType" defaultValue={data.xero?.sales_tax_type ?? ""}>
                    {(data.xero?.tax_rates as { name: string; taxType: string }[]).map((rate) => (
                      <option key={rate.taxType} value={rate.taxType}>
                        {rate.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </ActionForm>
          </section>
        ) : null}
      </main>
    </>
  );
}

function SeatsPanel({ seats }: { seats: AdminSeat[] }) {
  return (
    <section className="card grid gap-4">
      <div>
        <h2 className="text-xl font-semibold text-navy">Seats</h2>
        <p className="text-sm text-ink/75">
          Every seat an organisation has assigned, newest first. TalentLMS Active means the learner is active and enrolled on the course in TalentLMS
          right now. Point at a learner for their email address.
        </p>
      </div>
      {seats.length === 0 ? (
        <p>No seats have been assigned yet.</p>
      ) : (
        <TableWrap label="Seats">
          <table className="compact">
            <thead>
              <tr>
                <th>Learner</th>
                <th>Organisation</th>
                <th>Course</th>
                <th>Seat</th>
                <th className="num">Progress</th>
                <th>TalentLMS</th>
                <th>Access ends</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {seats.map((seat) => (
                <tr key={seat.id}>
                  <td className="max-w-44 truncate font-medium text-navy" title={seat.email}>
                    {seat.name}
                    <span className="sr-only">, {seat.email}</span>
                  </td>
                  <td className="max-w-40 truncate" title={seat.organisationName}>
                    {seat.organisationName || <span className="text-ink/60">—</span>}
                  </td>
                  <td className="max-w-48 truncate" title={seat.courseTitle}>
                    {seat.courseTitle}
                  </td>
                  <td title={`Invited ${seatDate(seat.invitedAt)}`}>
                    <StatusBadge status={seat.seatStatus} prefix="Seat" />
                  </td>
                  <td className="num">{seat.progress === null ? <span className="text-ink/60">—</span> : `${seat.progress}%`}</td>
                  <td>
                    <LmsBadge status={seat.lms} />
                  </td>
                  <td className="whitespace-nowrap">
                    {seat.accessEndsAt ? seatDate(seat.accessEndsAt) : <span className="text-ink/60">—</span>}
                    {seat.revokeReason ? <span className="text-ink/70"> · {revokeLabel(seat.revokeReason)}</span> : null}
                  </td>
                  <td className="text-right">
                    {seat.enrolmentId && seat.canExtend ? (
                      <FreeExtension enrolmentId={seat.enrolmentId} learner={seat.name} course={seat.courseTitle} months={seat.additionalMonths} />
                    ) : (
                      <span className="text-ink/60">{seat.enrolmentId ? "Refunded" : "Not taken up"}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </section>
  );
}

const revokeLabels: Record<string, string> = { time_ended: "time ended", completed: "completed", refunded: "refunded" };

function revokeLabel(reason: string): string {
  return revokeLabels[reason] ?? humanise(reason).toLowerCase();
}

function UserEdit({ detail }: { detail: Awaited<ReturnType<typeof adminUserDetail>> }) {
  if (!detail) {
    return (
      <section className="card grid gap-3">
        <p>That user was not found.</p>
        <Link href="?tab=users">Back to users</Link>
      </section>
    );
  }
  const { user, courses } = detail;
  return (
    <section className="card grid gap-5" aria-labelledby="user-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm">
            <Link href="?tab=users">← Users</Link>
          </p>
          <h2 id="user-heading" className="mt-1 text-xl font-semibold text-navy">
            {user.name}
          </h2>
        </div>
      </div>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-ink/70">Username</dt>
        <dd>{user.username}</dd>
        <dt className="text-ink/70">Email</dt>
        <dd className="break-all">
          {user.email}
          {user.emailConfirmed ? null : <span className="text-ink/70"> (not confirmed yet)</span>}
        </dd>
        <dt className="text-ink/70">User type</dt>
        <dd>{user.roles.map((role) => labels[role] ?? humanise(role)).join(", ") || "—"}</dd>
        {user.organisationName ? (
          <>
            <dt className="text-ink/70">Organisation</dt>
            <dd>{user.organisationName}</dd>
          </>
        ) : null}
      </dl>
      <div className="grid gap-3">
        <h3 className="font-semibold text-navy">Courses</h3>
        {courses.length === 0 ? (
          <p className="text-sm">{user.name} has never been enrolled on a course.</p>
        ) : (
          <TableWrap label={`Courses for ${user.name}`}>
            <table className="compact">
              <thead>
                <tr>
                  <th>Course</th>
                  <th>Through</th>
                  <th>Completion</th>
                  <th>Access</th>
                  <th>Access ends</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {courses.map((course) => (
                    <tr key={course.enrolmentId}>
                      <td className="font-medium text-navy">{course.courseTitle}</td>
                      <td>{course.source === "org_seat" ? course.organisationName || "Organisation seat" : "Bought individually"}</td>
                      <td>
                        <Completion course={course} />
                      </td>
                      <td>
                        <StatusBadge status={course.lmsAccess === "open" ? "open" : (course.revokeReason ?? "revoked")} prefix="Access" />
                      </td>
                      <td className="whitespace-nowrap">{seatDate(course.accessEndsAt)}</td>
                      <td className="text-right">
                        {course.canExtend ? (
                          <FreeExtension enrolmentId={course.enrolmentId} learner={user.name} course={course.courseTitle} months={course.additionalMonths} />
                        ) : (
                          <span className="text-ink/60">Refunded, cannot extend</span>
                        )}
                      </td>
                    </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <p className="text-sm text-ink/75">
          The extension button adds the course&apos;s additional months (set on the course) of free access. A running course is extended from its end date, one that has ended from today, and the
          learner&apos;s TalentLMS access reopens.
        </p>
      </div>
    </section>
  );
}

// `scope` keeps ids unique when the same field name appears in more than one form on a page.
function Field({
  scope,
  name,
  label,
  defaultValue = "",
  type = "text",
  autoComplete,
}: {
  scope: string;
  name: string;
  label: string;
  defaultValue?: string;
  type?: string;
  autoComplete?: string;
}) {
  const id = `${scope}-${name}`;
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input id={id} name={name} type={type} defaultValue={defaultValue} autoComplete={autoComplete} />
    </div>
  );
}

/** Refund requests from students who bought a course themselves, with the calculation they saw. */
function RefundsPanel({ refunds }: { refunds: AdminRefund[] }) {
  return (
    <section className="card grid gap-4">
      <div>
        <h2 className="text-xl font-semibold text-navy">Refund requests</h2>
        <p className="text-sm text-ink/75">
          A refund is what the student paid, less the course&apos;s admin fee and the extension price for each month (or part month) since they
          first opened the course. Processing it refunds them through Payfast and ends their course access.
        </p>
      </div>
      {refunds.length === 0 ? (
        <p>No refund requests.</p>
      ) : (
        <TableWrap label="Refund requests">
          <table className="compact">
            <thead>
              <tr>
                <th>Student</th>
                <th>Course</th>
                <th>Requested</th>
                <th className="num">Paid</th>
                <th className="num">Admin fee</th>
                <th className="num">Months used</th>
                <th className="num">Refund</th>
                <th>Status</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {refunds.map((refund) => {
                const quote = refund.quote;
                const known = typeof quote.paidCents === "number";
                return (
                  <tr key={refund.id}>
                    <td>
                      <span className="block font-medium text-navy">{refund.learner}</span>
                      <span className="block text-sm text-ink/70">{refund.email}</span>
                    </td>
                    <td>{refund.courseTitle}</td>
                    <td className="whitespace-nowrap">{seatDate(refund.createdAt)}</td>
                    <td className="num">{known ? rands(quote.paidCents ?? 0) : "—"}</td>
                    <td className="num">{known ? rands(quote.adminFeeCents ?? 0) : "—"}</td>
                    <td className="num whitespace-nowrap">
                      {known ? `${quote.monthsUsed ?? 0} × ${rands(quote.monthPriceCents ?? 0)}` : "—"}
                    </td>
                    <td className="num font-semibold">{rands(refund.amountCents)}</td>
                    <td>
                      <StatusBadge status={refund.status} prefix="Refund" />
                    </td>
                    <td>
                      {refund.status === "requested" || refund.status === "processing" ? (
                        <div className="flex flex-wrap justify-end gap-2">
                          <ActionForm
                            endpoint="/api/admin"
                            body={{ action: "refund", requestId: refund.id, decision: "process" }}
                            label="Process"
                            pendingLabel="Processing…"
                            confirmText={`Refund ${rands(refund.amountCents)} to ${refund.learner} through Payfast and end their course access?`}
                            compact
                          />
                          <ActionForm
                            endpoint="/api/admin"
                            body={{ action: "refund", requestId: refund.id, decision: "decline" }}
                            label="Decline"
                            confirmText="Decline this refund request? The student keeps their access."
                            variant="secondary"
                            compact
                          />
                        </div>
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
  );
}
