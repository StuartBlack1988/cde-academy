import { redirect } from "next/navigation";
import { PortalHeader, rands } from "@/components/chrome";
import { CoursesPanel, type AdminCourse } from "@/components/admin-courses";
import { ActionForm } from "@/components/pay-form";
import { SeatExtension } from "@/components/admin-seats";
import { adminHome, adminSeats, type AdminSeat } from "@/lib/commerce";
import { viewer } from "@/lib/http";
import { Badge, Notice, StatusBadge, TableWrap, humanise } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string; xero?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  if (!user.roles.includes("admin")) redirect("/choose-portal");
  const query = await searchParams;
  const tab = query.tab ?? "courses";
  const [data, seats] = await Promise.all([adminHome(), tab === "seats" ? adminSeats() : Promise.resolve([] as AdminSeat[])]);
  const courses = data.courses as AdminCourse[];
  return (
    <>
      <PortalHeader title="Admin portal" name={user.name} roles={user.roles} portal="admin" active={tab} />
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
            <h3 className="mt-6 font-semibold">Free months</h3>
            <ActionForm endpoint="/api/admin" body={{ action: "months" }} label="Add free months" resetOnSuccess>
              <Field scope="free" name="enrolmentId" label="Enrolment id" />
              <Field scope="free" name="months" label="Months" defaultValue="1" />
            </ActionForm>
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
        {tab === "refunds" ? (
          <section className="card grid gap-4">
            <h2 className="text-xl font-semibold text-navy">Refund requests</h2>
            {(data.refunds as { id: string; amount_cents: number; status: string; enrolment_id: string }[]).length === 0 ? <p>No refund requests.</p> : null}
            {(data.refunds as { id: string; amount_cents: number; status: string; enrolment_id: string }[]).map((refund) => (
              <div key={refund.id} className="grid gap-2 border-b border-line pb-3">
                <p className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold">{rands(refund.amount_cents)}</span>
                  <StatusBadge status={refund.status} prefix="Refund" />
                  <span className="text-sm text-ink/75">Enrolment {refund.enrolment_id.slice(0, 8)}</span>
                </p>
                {refund.status === "requested" || refund.status === "processing" ? (
                  <div className="flex flex-wrap items-start gap-2">
                    <ActionForm endpoint="/api/admin" body={{ action: "refund", requestId: refund.id, decision: "process" }} label="Process refund" pendingLabel="Processing…" confirmText="Send this partial refund and remove that person's access?" compact />
                    <ActionForm endpoint="/api/admin" body={{ action: "refund", requestId: refund.id, decision: "decline" }} label="Decline" confirmText="Decline this refund request? The person keeps their access." variant="secondary" compact />
                  </div>
                ) : null}
              </div>
            ))}
          </section>
        ) : null}
        {tab === "users" ? (
          <section className="card grid gap-4">
            <h2 className="text-xl font-semibold text-navy">Users</h2>
            <TableWrap label="Users">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Username</th>
                  <th>Roles</th>
                </tr>
              </thead>
              <tbody>
                {data.people.map((person) => (
                  <tr key={person.id}>
                    <td>{person.name}</td>
                    <td>{person.username}</td>
                    <td>{person.roles.map(humanise).join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </TableWrap>
            <ActionForm endpoint="/api/admin" body={{ action: "invite-admin" }} label="Invite an admin" resetOnSuccess>
              <Field scope="invite" name="name" label="Name" autoComplete="off" />
              <Field scope="invite" name="email" label="Email" type="email" autoComplete="off" />
            </ActionForm>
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
  const date = (value: string) => new Date(value).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" });
  return (
    <section className="card grid gap-4">
      <div>
        <h2 className="text-xl font-semibold text-navy">Seats</h2>
        <p className="text-sm text-ink/75">
          Every seat an organisation has assigned, newest first. Active means the learner is active and enrolled on the course in TalentLMS right now.
        </p>
      </div>
      {seats.length === 0 ? (
        <p>No seats have been assigned yet.</p>
      ) : (
        <TableWrap label="Seats">
          <table>
            <thead>
              <tr>
                <th>Learner</th>
                <th>Course</th>
                <th>Seat</th>
                <th className="num">Progress</th>
                <th>TalentLMS</th>
                <th>Access ends</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {seats.map((seat) => (
                <tr key={seat.id}>
                  <td>
                    <div className="font-semibold text-navy">{seat.name}</div>
                    <div className="text-sm text-ink/75">{seat.email}</div>
                  </td>
                  <td>
                    <div>{seat.courseTitle}</div>
                    {seat.organisationName ? <div className="text-sm text-ink/75">{seat.organisationName}</div> : null}
                  </td>
                  <td>
                    <StatusBadge status={seat.seatStatus} prefix="Seat" />
                    <div className="mt-1 whitespace-nowrap text-xs text-ink/70">Invited {date(seat.invitedAt)}</div>
                  </td>
                  <td className="num">
                    {seat.progress === null ? (
                      <span className="text-ink/60" aria-label="No progress yet">—</span>
                    ) : (
                      <div className="grid justify-items-end gap-1">
                        <span className="font-semibold">{seat.progress}%</span>
                        <span aria-hidden="true" className="block h-1.5 w-20 overflow-hidden rounded-full bg-mist">
                          <span className="block h-full rounded-full bg-blue" style={{ width: `${Math.min(100, Math.max(0, seat.progress))}%` }} />
                        </span>
                      </div>
                    )}
                  </td>
                  <td>
                    {seat.lms === "active" ? (
                      <Badge tone="success"><span className="sr-only">TalentLMS: </span>Active</Badge>
                    ) : seat.lms === "inactive" ? (
                      <Badge tone="neutral"><span className="sr-only">TalentLMS: </span>Inactive</Badge>
                    ) : (
                      <Badge tone="warning"><span className="sr-only">TalentLMS: </span>Unknown</Badge>
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    {seat.accessEndsAt ? date(seat.accessEndsAt) : <span className="text-ink/60">—</span>}
                    {seat.revokeReason ? <div className="mt-1"><StatusBadge status={seat.revokeReason} prefix="Ended because" /></div> : null}
                  </td>
                  <td className="text-right">
                    {seat.enrolmentId && seat.canExtend ? (
                      <SeatExtension enrolmentId={seat.enrolmentId} learner={seat.name} />
                    ) : (
                      <span className="text-sm text-ink/60">{seat.enrolmentId ? "Refunded" : "Not taken up"}</span>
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
