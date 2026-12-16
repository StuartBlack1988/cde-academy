import Link from "next/link";
import { Fragment, Suspense } from "react";
import { redirect } from "next/navigation";
import { ReferralGate } from "@/components/referral-gate";
import { PortalHeader, labels } from "@/components/chrome";
import { CoursesPanel, type AdminCourse } from "@/components/admin-courses";
import { DownloadsPanel, ProductsNav } from "@/components/admin-downloads";
import { adminDownloads } from "@/lib/commerce";
import { ActionForm } from "@/components/pay-form";
import { FreeExtension, HoldExtension } from "@/components/admin-seats";
import { CrudPanel, DriftPanel } from "@/components/admin-crud";
import { InviteUser } from "@/components/admin-invite";
import { SourcesPanel, sourceRanges } from "@/components/admin-sources";
import { CourseFeedbackPanel, type FeedbackView } from "@/components/admin-feedback";
import { feedbackReport, type FeedbackReport } from "@/lib/feedback";
import { ConnectionsPanel } from "@/components/admin-connections";
import { CpdPanel } from "@/components/admin-cpd";
import { ResetMfa } from "@/components/admin-person";
import { loadMfaRoles } from "@/lib/accounts";
import { cpdCompletions, type CpdRow } from "@/lib/cpd";
import { admin, logIfFailed } from "@/lib/db";
import { checkConnections } from "@/lib/connections";
import { crudOverview, lmsDrift } from "@/lib/crud";
import { sourcesReport } from "@/lib/referrals";
import { RecordPayment, RecordRefund } from "@/components/reconcile";
import { loadPlatformSettings } from "@/lib/profile";
import { adminHolds, adminHome, adminRefunds, manualPaymentOptions, adminSeats, adminUserDetail, type AdminHoldPool, type AdminHoldRequest, type AdminOrderView, type AdminRefund, type AdminSeat } from "@/lib/commerce";
import { addDays, formatDate, rands, todaySast } from "@/lib/format";
import { viewer } from "@/lib/http";
import { Completion, LmsBadge, seatDate } from "@/components/seats";
import { StatusBadge, TableWrap, humanise } from "@/components/ui";

export const metadata = { title: "Admin portal" };

export const dynamic = "force-dynamic";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string; view?: string; course?: string; xero?: string; run?: string; user?: string; from?: string; to?: string; q?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  if (!user.roles.includes("admin")) redirect(user.mfaHeld.includes("admin") ? "/mfa?next=/admin" : "/choose-portal");
  const query = await searchParams;
  // Settings, Connections and CRUD are now one System tab; old links (e.g. emailed CRUD run links) still land there.
  if (query.tab === "settings" || query.tab === "connections" || query.tab === "crud") {
    const next = new URLSearchParams({ tab: "system" });
    if (query.xero) next.set("xero", "connected");
    if (query.run) next.set("run", query.run);
    redirect(`/admin?${next}${query.run ? "#run-details" : ""}`);
  }
  // Orders and Refunds are now one Billing tab.
  if (query.tab === "orders") redirect("/admin?tab=billing");
  // Sources is now a view of the Feedback tab.
  if (query.tab === "sources") {
    const next = new URLSearchParams({ tab: "feedback", view: "sources" });
    if (query.from) next.set("from", query.from);
    if (query.to) next.set("to", query.to);
    redirect(`/admin?${next}`);
  }
  if (query.tab === "refunds") redirect("/admin?tab=billing#refunds");
  // Courses is now the first view of the Products tab.
  if (query.tab === "courses") redirect("/admin?tab=products");
  const tab = query.tab ?? "products";
  const editing = tab === "users" && query.user && uuid.test(query.user) ? query.user : null;
  const feedbackView: FeedbackView = query.view === "course" ? "course" : "sources";
  const day = /^\d{4}-\d{2}-\d{2}$/;
  // CPD defaults to the last week, for the weekly HPCSA submission; Sources to the last 12 months.
  const today = todaySast();
  const defaultRange =
    tab === "cpd" ? { from: addDays(today, -7), to: today } : sourceRanges()[2];
  const from = query.from && day.test(query.from) ? query.from : defaultRange.from;
  const to = query.to && day.test(query.to) ? query.to : defaultRange.to;
  // Opening someone's details is recorded, so access to personal information can be traced (POPIA s 19).
  if (editing) await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "admin_viewed_person", detail: { userId: editing } }), "Audit log");
  const [data, seats, holds, drift, crud, person, refunds, sources, reconcile, platform, cpd, feedback] = await Promise.all([
    // Only what the open tab shows: orders for Billing, people for the Users list.
    adminHome({ orders: tab === "billing", people: tab === "users" && !editing, search: query.q }),
    tab === "seats" ? adminSeats() : Promise.resolve([] as AdminSeat[]),
    tab === "seats" ? adminHolds() : Promise.resolve(null),
    tab === "seats" ? lmsDrift() : Promise.resolve(null),
    tab === "system" ? crudOverview() : Promise.resolve(null),
    editing ? adminUserDetail(editing) : Promise.resolve(null),
    tab === "billing" ? adminRefunds() : Promise.resolve([] as AdminRefund[]),
    tab === "feedback" && feedbackView === "sources" ? sourcesReport(from <= to ? from : to, from <= to ? to : from) : Promise.resolve(null),
    tab === "billing" ? manualPaymentOptions() : Promise.resolve(null),
    tab === "billing" ? loadPlatformSettings() : Promise.resolve(null),
    tab === "cpd" ? cpdCompletions(from <= to ? from : to, from <= to ? to : from) : Promise.resolve(null as CpdRow[] | null),
    tab === "feedback" && feedbackView === "course"
      ? feedbackReport(from <= to ? from : to, from <= to ? to : from, query.course ?? "")
      : Promise.resolve(null as FeedbackReport | null),
  ]);
  const courses = data.courses as AdminCourse[];
  const productsView = query.view === "downloads" ? "downloads" : "courses";
  const downloads = tab === "products" && productsView === "downloads" ? await adminDownloads() : null;
  // The Course feedback view shows testimonials with the writer's name, so opening it is recorded (POPIA s 19).
  if (feedback) {
    await logIfFailed(
      admin().from("audit_log").insert({ actor_id: user.id, action: "feedback_viewed", detail: { from: feedback.from, to: feedback.to, courseId: feedback.courseId || null } }),
      "Audit log",
    );
  }
  // The Feedback tab is a dashboard that fills the screen below the header, with no page scroll on a desktop.
  if (tab === "feedback") {
    return (
      <div className="flex flex-col lg:h-dvh lg:overflow-hidden">
        <div className="shrink-0">
          <PortalHeader title="Admin portal" name={user.name} roles={user.roles} portal="admin" active={tab} />
        </div>
        <ReferralGate />
        {/* flex-1! beats the global #main rule (flex: 1 0 auto), which would stop it shrinking to the screen. */}
        <main id="main" className="mx-auto flex w-full max-w-6xl flex-col px-4 py-4 lg:min-h-0 lg:flex-1!">
          {feedbackView === "sources" && sources ? <SourcesPanel report={sources} /> : null}
          {feedbackView === "course" && feedback ? <CourseFeedbackPanel report={feedback} /> : null}
        </main>
      </div>
    );
  }
  return (
    <>
      <PortalHeader title="Admin portal" name={user.name} roles={user.roles} portal="admin" active={tab} />
      <ReferralGate />
      <main id="main" className="mx-auto grid max-w-6xl gap-4 px-4 py-8">
        {/* Courses and downloads are views of this tab; webinars (phase 3) join them. */}
        {tab === "products" ? <ProductsNav view={productsView} /> : null}
        {tab === "products" && productsView === "courses" ? <CoursesPanel courses={courses} /> : null}
        {downloads ? <DownloadsPanel downloads={downloads.downloads} categories={downloads.categories} /> : null}
        {tab === "system" ? (
          // Streams in when the outside services answer, so the rest of the tab doesn't wait for them.
          <Suspense fallback={<ConnectionsLoading />}>
            <LiveConnections xeroJustConnected={Boolean(query.xero)} />
          </Suspense>
        ) : null}
        {tab === "billing" ? (
          <section className="card">
            <h2 className="mb-1 text-xl font-semibold text-navy">Orders</h2>
            <p className="mb-4 text-sm text-ink/75">
              One row per thing bought. Lines paid together share an order number; each party in a payment gets its own invoice, so lines with the same
              order number and the same &ldquo;Invoiced to&rdquo; share one. Use Record refund on a row for money paid back outside the refund requests below.
            </p>
            <TableWrap label="Orders">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Date</th>
                  <th className="num">Amount</th>
                  <th>Payment</th>
                  <th>Access</th>
                  <th>Invoice</th>
                  <th>Refunds</th>
                </tr>
              </thead>
              <tbody>
                {(data.orders as AdminOrderView[]).map((order) => (
                  <tr key={order.id}>
                    <td className="min-w-64 !whitespace-normal">
                      <span className="block font-semibold text-navy">
                        {order.kind}
                        {order.quantity ? <span className="font-normal text-ink/75"> · {order.quantity}</span> : null}
                      </span>
                      <span className="block">{order.courseTitle}</span>
                      {order.organisation ? <span className="block text-sm text-ink/75">Organisation: {order.organisation}</span> : null}
                      <span className="block text-sm text-ink/75">
                        {order.orderNumber ? `Order ${order.orderNumber} · ` : ""}Invoiced to {order.invoicedTo}
                      </span>
                      {order.people.length ? (
                        <span className="block text-sm text-ink/75 [overflow-wrap:anywhere]">
                          {order.kind.startsWith("Organisational") ? "Learners: " : order.download ? "Buyer: " : "Student: "}
                          {order.people.map((person) => (person.email ? `${person.name} (${person.email})` : person.name)).join(", ")}
                        </span>
                      ) : null}
                      {order.method !== "payfast" ? (
                        <span className="block text-sm text-ink/75">
                          Paid by {order.method === "eft" ? "EFT" : order.method}
                          {order.reference ? `, ref ${order.reference}` : ""}
                          {order.note ? ` · ${order.note}` : ""}
                        </span>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap">{formatDate(order.createdAt)}</td>
                    <td className="num">{rands(order.amountCents)}</td>
                    <td><StatusBadge status={order.status} prefix="Payment" /></td>
                    <td className="!whitespace-normal">
                      <StatusBadge status={order.provisionStatus} prefix="Access" />
                      {order.provisionError ? <span className="mt-1 block max-w-xs text-sm text-amber-800">{order.provisionError}</span> : null}
                      {order.download ? (
                        <span className="mt-1 block text-sm text-ink/75">
                          {order.download.revoked ? "Access ended" : order.download.downloaded ? "Downloaded" : "Not downloaded yet"}
                        </span>
                      ) : null}
                    </td>
                    <td className="!whitespace-normal">
                      {order.xeroInvoiceId ? <span className="font-mono text-sm">{order.xeroInvoiceId}</span> : <StatusBadge status={order.invoiceStatus} prefix="Invoice" />}
                      {order.invoiceError ? <span className="mt-1 block max-w-xs text-sm text-amber-800">{order.invoiceError}</span> : null}
                      {order.retryNote ? <span className="mt-1 block max-w-xs text-sm text-ink/75">{order.retryNote}</span> : null}
                      {order.canRetry ? (
                        <div className="mt-1">
                          <ActionForm
                            endpoint="/api/admin"
                            body={{ action: "retry-order", orderId: order.id }}
                            label="Retry now"
                            pendingLabel="Retrying…"
                            variant="secondary"
                            compact
                          />
                        </div>
                      ) : null}
                    </td>
                    <td className="min-w-40 !whitespace-normal align-top">
                      {order.refundedCents ? <span className="block text-sm">Refunded {rands(order.refundedCents)}</span> : null}
                      {order.recordedRefunds.map((refund) => (
                        <span key={refund.id} className="block text-sm text-ink/75">
                          {shortDate(refund.date)}: {rands(refund.amountCents)} · Xero{" "}
                          {refund.creditStatus === "complete" ? "done" : refund.creditStatus === "failed" ? `failed (${refund.creditError ?? "will retry"})` : "pending"}
                        </span>
                      ))}
                      {order.status === "paid" && order.amountCents > 0 ? (
                        <RecordRefund
                          orderId={order.id}
                          leftCents={order.amountCents - order.refundedCents}
                          canEndAccess={order.canEndAccess}
                          download={order.download}
                          label={`${order.kind}, ${order.courseTitle}`}
                        />
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </TableWrap>
          </section>
        ) : null}
        {tab === "billing" ? <RefundsPanel refunds={refunds} /> : null}
        {tab === "billing" && reconcile && platform ? (
          <section id="record-payment" className="card grid scroll-mt-24 gap-4">
            <div>
              <h2 className="text-xl font-semibold text-navy">Record a payment</h2>
              <p className="text-sm text-ink/75">For money received outside Payfast, such as an EFT straight into the bank account.</p>
            </div>
            <RecordPayment options={reconcile} bankCodeSet={Boolean(platform.bankCode)} />
          </section>
        ) : null}
        {tab === "seats" && holds ? <HoldsPanel requests={holds.requests} pools={holds.pools} extensionMonths={holds.extensionMonths} /> : null}
        {tab === "seats" ? <SeatsPanel seats={seats} /> : null}
        {tab === "seats" && drift ? <DriftPanel drift={drift} /> : null}
        {crud ? <CrudPanel {...crud} openRunId={query.run} /> : null}

        {tab === "cpd" && cpd ? <CpdPanel rows={cpd} from={from <= to ? from : to} to={from <= to ? to : from} /> : null}
        {tab === "users" && editing ? <UserEdit detail={person} /> : null}
        {tab === "users" && !editing ? (
          <section className="card grid gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-semibold text-navy">Users</h2>
              <InviteUser />
            </div>
            <form method="get" className="flex flex-wrap items-end gap-2" role="search">
              <input type="hidden" name="tab" value="users" />
              <div className="grid gap-1">
                <label htmlFor="people-search">Find a person</label>
                <input id="people-search" name="q" type="search" defaultValue={query.q ?? ""} maxLength={200} placeholder="Full email, username or name" />
              </div>
              <button type="submit" className="btn secondary">Search</button>
              {query.q ? <Link href="?tab=users">Clear</Link> : null}
            </form>
            {query.q ? (
              <p className="text-sm text-ink" role="status">
                {data.people.length ? `${data.people.length} found.` : "Nobody matches."}
                {query.q.includes("@") ? " Emails are matched in full." : ""}
                {data.searchPartial ? " Names are only searched among the newest 5,000 people; search by email or username to find older accounts." : ""}
              </p>
            ) : null}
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
      </main>
    </>
  );
}

const shortDate = formatDate;

function HoldsPanel({ requests, pools, extensionMonths }: { requests: AdminHoldRequest[]; pools: AdminHoldPool[]; extensionMonths: number }) {
  return (
    <section className="card grid gap-6">
      <div className="grid gap-3">
        <div>
          <h2 className="text-xl font-semibold text-navy">Seat hold extensions and reinstatements</h2>
          <p className="text-sm text-ink/75">
            Organisations extending the hold on a course&apos;s untaken seats (in the last month before the hold date) or reinstating a hold that
            has lapsed, newest first. Both take effect as soon as they are paid, and you are emailed about each reinstatement. The two fees are
            set in your profile&apos;s admin section; each covers all the seats in one request.
          </p>
        </div>
        {requests.length === 0 ? (
          <p>No organisation has extended or reinstated a seat hold yet.</p>
        ) : (
          <TableWrap label="Seat hold extensions and reinstatements">
            <table>
              <thead>
                <tr>
                  <th>Requested</th>
                  <th>Organisation</th>
                  <th>Type</th>
                  <th>Course</th>
                  <th>Seats covered</th>
                  <th className="num">Fee</th>
                  <th>Payment</th>
                  <th>New hold date</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((request) => (
                  <tr key={request.id}>
                    <td className="whitespace-nowrap">{shortDate(request.createdAt)}</td>
                    <td>{request.organisation}</td>
                    <td>{request.reinstatement ? "Reinstatement" : "Extension"}</td>
                    <td className="min-w-48 !whitespace-normal">{request.courseTitle}</td>
                    <td className="!whitespace-normal">
                      {request.unused + request.waiting} seats
                      <div className="text-xs text-ink/70">
                        {request.unused} not assigned · {request.waiting} awaiting acceptance · +{request.months} months
                      </div>
                    </td>
                    <td className="num">{request.feeCents ? rands(request.feeCents) : "Free"}</td>
                    <td>
                      {request.feeCents ? <StatusBadge status={request.status} prefix="Payment" /> : <span className="text-ink/70">Not needed</span>}
                    </td>
                    <td className="whitespace-nowrap">
                      {request.newHoldUntil ? shortDate(request.newHoldUntil) : request.status === "paid" ? <StatusBadge status={request.provisionStatus} prefix="Extension" /> : <span className="text-ink/75">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </div>
      <div className="grid gap-3">
        <div>
          <h3 className="text-lg font-semibold text-navy">Extend a seat hold</h3>
          <p className="text-sm text-ink/75">
            Seat purchases that still hold seats nobody has taken up, soonest to lapse first. Extending here, or reinstating a lapsed hold, is
            free for the organisation and works at any time. It adds the hold extension months set in your profile&apos;s admin section: a running
            hold moves on from its hold date, and a lapsed one is reinstated from today.
          </p>
        </div>
        {pools.length === 0 ? (
          <p>No seat purchase is holding unaccepted seats.</p>
        ) : (
          <TableWrap label="Seat purchases on hold">
            <table className="compact">
              <thead>
                <tr>
                  <th>Organisation</th>
                  <th>Course</th>
                  <th className="num">Not assigned</th>
                  <th className="num">Awaiting acceptance</th>
                  <th>Held until</th>
                  <th className="text-right">Extend</th>
                </tr>
              </thead>
              <tbody>
                {pools.map((pool) => (
                  <tr key={pool.id}>
                    <td>{pool.organisation}</td>
                    <td className="min-w-48 !whitespace-normal">
                      {pool.courseTitle}
                      <div className="text-xs text-ink/70">{pool.seatsPurchased} seats bought</div>
                    </td>
                    <td className="num">{pool.unused}</td>
                    <td className="num">{pool.waiting}</td>
                    <td className="whitespace-nowrap">
                      {shortDate(pool.holdUntil)}
                      {new Date(pool.holdUntil).getTime() <= Date.now() ? (
                        <div className="mt-1">
                          <StatusBadge status="lapsed" prefix="Hold" />
                        </div>
                      ) : null}
                    </td>
                    <td className="text-right">
                      <HoldExtension poolId={pool.id} organisation={pool.organisation} course={pool.courseTitle} months={extensionMonths} holdUntil={pool.holdUntil} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </div>
    </section>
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
                    {seat.organisationName || <span className="text-ink/75">—</span>}
                  </td>
                  <td className="max-w-48 truncate" title={seat.courseTitle}>
                    {seat.courseTitle}
                  </td>
                  <td title={`Invited ${seatDate(seat.invitedAt)}`}>
                    <StatusBadge status={seat.seatStatus} prefix="Seat" />
                  </td>
                  <td className="num">{seat.progress === null ? <span className="text-ink/75">—</span> : `${seat.progress}%`}</td>
                  <td>
                    <LmsBadge status={seat.lms} />
                  </td>
                  <td className="whitespace-nowrap">
                    {seat.accessEndsAt ? seatDate(seat.accessEndsAt) : <span className="text-ink/75">—</span>}
                    {seat.revokeReason ? <span className="text-ink/70"> · {revokeLabel(seat.revokeReason)}</span> : null}
                  </td>
                  <td className="text-right">
                    {seat.enrolmentId && seat.canExtend ? (
                      <FreeExtension enrolmentId={seat.enrolmentId} learner={seat.name} course={seat.courseTitle} months={seat.additionalMonths} endsAt={seat.accessEndsAt} />
                    ) : (
                      <span className="text-ink/75">{seat.enrolmentId ? "Refunded" : "Not taken up"}</span>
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

async function UserEdit({ detail }: { detail: Awaited<ReturnType<typeof adminUserDetail>> }) {
  if (!detail) {
    return (
      <section className="card grid gap-3">
        <p>That user was not found.</p>
        <Link href="?tab=users">Back to users</Link>
      </section>
    );
  }
  const { user, courses } = detail;
  const mfaRoles = await loadMfaRoles();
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
        {user.hpcsaNumber ? (
          <>
            <dt className="text-ink/70">HPCSA number</dt>
            <dd>{user.hpcsaNumber}</dd>
          </>
        ) : null}
        {user.nursingNumber ? (
          <>
            <dt className="text-ink/70">Nursing Council number</dt>
            <dd>{user.nursingNumber}</dd>
          </>
        ) : null}
      </dl>
      <div className="flex flex-wrap items-center gap-3">
        <a className="btn secondary no-underline" href={`/api/admin/export?userId=${user.id}`} download>
          Download their data
        </a>
        {/* Anyone with a role that needs two-step sign-in may have an authenticator app to reset. */}
        {user.roles.some((role) => mfaRoles.includes(role)) ? <ResetMfa userId={user.id} name={user.name} /> : null}
        <p className="basis-full text-sm text-ink/75">
          The download is everything we hold about {user.name}, for a POPIA access request. Send it only to them, and only once you have confirmed
          who is asking.
        </p>
      </div>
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
                          <FreeExtension enrolmentId={course.enrolmentId} learner={user.name} course={course.courseTitle} months={course.additionalMonths} endsAt={course.accessEndsAt} />
                        ) : (
                          <span className="text-ink/75">Refunded, cannot extend</span>
                        )}
                      </td>
                    </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        <p className="text-sm text-ink/75">
          The extension button adds the course&apos;s additional months (set on the course) of free access, added to the date access ends, or to today
          if it has already ended, and the learner&apos;s TalentLMS access reopens.
        </p>
      </div>
    </section>
  );
}

/** Refund requests from students who bought a course themselves, with the calculation they saw. */
function RefundsPanel({ refunds }: { refunds: AdminRefund[] }) {
  return (
    <section id="refunds" className="card grid scroll-mt-24 gap-4">
      <div>
        <h2 className="text-xl font-semibold text-navy">Refund requests</h2>
        <p className="text-sm text-ink/75">
          A refund is what the student paid, less the refund admin fee (set in your profile&apos;s admin section) and the course&apos;s extension price for each month (or part month) since they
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
                  <Fragment key={refund.id}>
                    <tr>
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
                        {refund.payfastCheck ? (
                          <span className="text-sm whitespace-nowrap text-amber-800">Check below</span>
                        ) : refund.status === "requested" || refund.status === "processing" ? (
                          <div className="flex flex-wrap justify-end gap-2">
                            <ActionForm
                              endpoint="/api/admin"
                              body={{ action: "refund", requestId: refund.id, decision: "process" }}
                              label="Process"
                              pendingLabel="Processing…"
                              confirm={{ title: `Refund ${refund.learner}?`, body: `${rands(refund.amountCents)} goes back through Payfast and their course access ends.`, confirmLabel: "Refund and end access", destructive: true }}
                              compact
                            />
                            <ActionForm
                              endpoint="/api/admin"
                              body={{ action: "refund", requestId: refund.id, decision: "decline" }}
                              label="Decline"
                              confirm={{ title: "Decline this refund request?", body: "The student keeps their access.", confirmLabel: "Decline request" }}
                              variant="secondary"
                              compact
                            />
                          </div>
                        ) : null}
                      </td>
                    </tr>
                    {refund.payfastCheck ? (
                      <tr>
                        <td colSpan={9} className="bg-amber-50">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <p className="max-w-prose text-sm text-amber-900" role="status">
                              <span className="font-semibold">Check Payfast:</span> a refund of {rands(refund.payfastCheck.amountCents)} on payment{" "}
                              {refund.payfastCheck.pfPaymentId}
                              {refund.payfastCheck.refundId ? ` (refund ${refund.payfastCheck.refundId})` : ""} was sent on {seatDate(refund.payfastCheck.startedAt)}, but
                              its result wasn&apos;t saved{refund.payfastCheck.problem ? `: ${refund.payfastCheck.problem}` : ""}.
                            </p>
                            <div className="flex flex-wrap gap-2">
                              <ActionForm
                                endpoint="/api/admin"
                                body={{ action: "refund", requestId: refund.id, decision: "process", payfastOutcome: "sent" }}
                                label="It was refunded"
                                pendingLabel="Processing…"
                                confirm={{ title: "Payfast shows this refund?", body: `Payfast shows ${rands(refund.payfastCheck.amountCents)} refunded on payment ${refund.payfastCheck.pfPaymentId}. It is recorded as paid and the refund carries on.`, confirmLabel: "Yes, it was refunded" }}
                                compact
                              />
                              <ActionForm
                                endpoint="/api/admin"
                                body={{ action: "refund", requestId: refund.id, decision: "process", payfastOutcome: "not_sent" }}
                                label="Not refunded: send again"
                                pendingLabel="Processing…"
                                confirm={{ title: "Send the refund again?", body: `Payfast shows no refund on payment ${refund.payfastCheck.pfPaymentId}. ${rands(refund.payfastCheck.amountCents)} is sent through Payfast again.`, confirmLabel: "Send again", destructive: true }}
                                variant="secondary"
                                compact
                              />
                            </div>
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
    </section>
  );
}

async function LiveConnections({ xeroJustConnected }: { xeroJustConnected: boolean }) {
  return <ConnectionsPanel initial={await checkConnections()} xeroJustConnected={xeroJustConnected} />;
}

function ConnectionsLoading() {
  return (
    <section className="card" role="status" aria-live="polite">
      <h2 className="text-xl font-semibold text-navy">Connections</h2>
      <p className="mt-1 text-ink/75">Checking Payfast, Xero, TalentLMS and email…</p>
    </section>
  );
}
