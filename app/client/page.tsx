import { redirect } from "next/navigation";
import { PortalHeader, months, rands } from "@/components/chrome";
import { ActionForm } from "@/components/pay-form";
import { ExtendPay } from "@/components/seat-extend";
import { LmsBadge, ProgressCell, seatDate } from "@/components/seats";
import { SeatBuy } from "@/components/seat-buy";
import { clientPortal, clientReport } from "@/lib/commerce";
import { ProgressReportView } from "@/components/progress-report";
import { viewer } from "@/lib/http";
import { StatusBadge, TableWrap, humanise } from "@/components/ui";

export const dynamic = "force-dynamic";

const TABS = ["seats", "buy", "reports", "payments"] as const;
type Tab = (typeof TABS)[number];

export default async function ClientPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  if (!user.roles.includes("client")) redirect("/choose-portal");
  const query = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(query.tab ?? "") ? (query.tab as Tab) : "seats";
  if (tab === "reports") {
    const report = await clientReport(user);
    return (
      <>
        <PortalHeader title="Organisation portal" name={user.name} roles={user.roles} portal="client" active={tab} />
        <main id="main" className="mx-auto grid max-w-6xl gap-6 px-4 py-8">
          <ProgressReportView report={report} />
        </main>
      </>
    );
  }
  const data = await clientPortal(user);
  return (
    <>
      <PortalHeader title="Organisation portal" name={data.name} roles={data.roles} portal="client" active={tab} />
      <main id="main" className="mx-auto grid max-w-6xl gap-6 px-4 py-8">
        {tab === "buy" ? (
        <section id="buy" className="card grid gap-4">
          <h2 className="text-xl font-semibold text-navy">Buy seats</h2>
          {data.courses.length === 0 ? <p>No published courses yet.</p> : null}
          {data.courses.map((course) => (
            <div key={course.slug} className="grid gap-2 border-b border-line pb-3">
              <p>
                {course.title} · {rands(course.seatPriceCents)} per seat
              </p>
              <SeatBuy slug={course.slug} priceLabel={rands(course.seatPriceCents)} />
            </div>
          ))}
          <h3 className="font-semibold">Seat pools</h3>
          {data.pools.length === 0 ? <p>Buy seats to invite learners. Unused seats lapse on the date shown.</p> : null}
          {data.pools.map((pool) => (
            <div key={pool.id} className="grid gap-2">
              <p>
                {pool.courseTitle}: {pool.seatsLeft} left, accept by {new Date(pool.holdUntil).toLocaleDateString("en-ZA")}, {months(pool.accessMonths)} once accepted
              </p>
              {pool.seatsLeft > 0 ? (
                <ActionForm endpoint="/api/client" body={{ action: "invite", poolId: pool.id }} label="Send invite" pendingLabel="Sending…" resetOnSuccess>
                  <div>
                    <label htmlFor={`name-${pool.id}`}>Name</label>
                    <input id={`name-${pool.id}`} name="name" required />
                  </div>
                  <div>
                    <label htmlFor={`email-${pool.id}`}>Email</label>
                    <input id={`email-${pool.id}`} name="email" type="email" required />
                  </div>
                </ActionForm>
              ) : null}
            </div>
          ))}
        </section>
        ) : null}
        {tab === "seats" ? (
        <section id="seats" className="card grid gap-4">
          <div>
            <h2 className="text-xl font-semibold text-navy">Seats</h2>
            <p className="text-sm text-ink/75">
              Everyone your organisation has given a seat to, newest first. Active means the learner is active and enrolled on the course in TalentLMS right now.
            </p>
          </div>
          {data.people.length === 0 ? (
            <p>Invited and accepted learners will show here.</p>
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
                  {data.people.map((person) => (
                    <tr key={person.id}>
                      <td>
                        <div className="font-semibold text-navy">{person.name}</div>
                        <div className="text-sm text-ink/75">{person.email}</div>
                      </td>
                      <td>{person.courseTitle}</td>
                      <td>
                        <StatusBadge status={person.status} prefix="Seat" />
                        <div className="mt-1 whitespace-nowrap text-xs text-ink/70">
                          {person.status === "invited" ? "Starts when accepted" : `Invited ${seatDate(person.invitedAt)}`}
                        </div>
                      </td>
                      <td className="num">
                        <ProgressCell percent={person.progress} />
                      </td>
                      <td>{person.status === "accepted" ? <LmsBadge status={person.lms} /> : <LmsBadge status="inactive" />}</td>
                      <td className="whitespace-nowrap">
                        {person.accessEndsAt ? seatDate(person.accessEndsAt) : <span className="text-ink/60">—</span>}
                        {person.lmsAccess === "refunded" || person.lmsAccess === "time_ended" || person.lmsAccess === "completed" ? (
                          <div className="mt-1">
                            <StatusBadge status={person.lmsAccess} prefix="Ended because" />
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <div className="grid justify-items-end gap-2">
                          {person.enrolmentId && person.status === "accepted" && person.canExtend ? (
                            <ExtendPay
                              id={person.enrolmentId}
                              learner={person.name}
                              endpoint="/api/client"
                              body={{ action: "extend", courseSlug: person.courseSlug, enrolmentIds: [person.enrolmentId] }}
                              monthPriceCents={person.extensionPriceCents}
                            />
                          ) : null}
                          {person.status === "invited" ? (
                            <div className="flex flex-wrap justify-end gap-2">
                              <ActionForm endpoint="/api/client" body={{ action: "resend", assignmentId: person.id }} label="Resend" pendingLabel="Sending…" variant="secondary" compact />
                              <ActionForm endpoint="/api/client" body={{ action: "cancel", assignmentId: person.id }} label="Cancel invite" confirmText="Cancel this invite and free the seat?" variant="secondary" compact />
                            </div>
                          ) : null}
                          {person.canRefund && person.enrolmentId ? (
                            <ActionForm
                              endpoint="/api/client"
                              body={{ action: "refund", enrolmentId: person.enrolmentId }}
                              label={`Request refund ${rands(person.refundAmountCents)}`}
                              confirmText="Request a refund for this person only?"
                              variant="secondary"
                              compact
                            />
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </section>
        ) : null}
        {tab === "payments" ? (
        <section id="payments" className="card grid gap-3">
          <h2 className="text-xl font-semibold text-navy">Payments and admins</h2>
          <ActionForm endpoint="/api/client" body={{ action: "billing" }} label="Save billing email">
            <div>
              <label htmlFor="email">Billing email</label>
              <input id="email" name="email" type="email" defaultValue={data.organisation.billingEmail} required />
            </div>
          </ActionForm>
          <ul>
            {data.orders.map((order) => (
              <li key={order.id}>
                {humanise(order.type)} · {rands(order.amountCents)} · <StatusBadge status={order.status} prefix="Payment" />
                {order.status === "paid" && order.provisionStatus !== "complete" ? " · access is being prepared" : ""}
              </li>
            ))}
          </ul>
          <h3 className="font-semibold">Organisation admins</h3>
          <ul>
            {data.admins.map((admin) => (
              <li key={admin.id} className="flex items-center justify-between gap-3 py-1">
                <span>
                  {admin.name} ({admin.username})
                </span>
                {admin.id !== user.id ? (
                  <ActionForm endpoint="/api/client" body={{ action: "admin-remove", userId: admin.id }} label="Remove" pendingLabel="Removing…" confirmText={`Remove ${admin.name} as an organisation admin?`} danger compact />
                ) : null}
              </li>
            ))}
          </ul>
          <ActionForm endpoint="/api/client" body={{ action: "admin-invite" }} label="Invite an organisation admin" pendingLabel="Sending…" resetOnSuccess>
            <div>
              <label htmlFor="admin-name">Name</label>
              <input id="admin-name" name="name" required />
            </div>
            <div>
              <label htmlFor="admin-email">Email</label>
              <input id="admin-email" name="email" type="email" required />
            </div>
          </ActionForm>
        </section>
        ) : null}
      </main>
    </>
  );
}

