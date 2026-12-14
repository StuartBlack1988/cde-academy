import Link from "next/link";
import { redirect } from "next/navigation";
import { ReferralGate } from "@/components/referral-gate";
import { PortalHeader, rands } from "@/components/chrome";
import { ActionForm } from "@/components/pay-form";
import { ExtendPay } from "@/components/seat-extend";
import { LmsBadge, ProgressCell, seatDate } from "@/components/seats";
import { BuySeats, InviteStudents } from "@/components/client-seats";
import { clientPortal, clientReport } from "@/lib/commerce";
import { ProgressReportView } from "@/components/progress-report";
import { viewer } from "@/lib/http";
import { StatusBadge, TableWrap, humanise } from "@/components/ui";

export const dynamic = "force-dynamic";

const TABS = ["seats", "reports", "payments"] as const;
type Tab = (typeof TABS)[number];

export default async function ClientPage({ searchParams }: { searchParams: Promise<{ tab?: string; buy?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  if (!user.roles.includes("client")) redirect("/choose-portal");
  const query = await searchParams;
  const can = {
    buy: user.orgPermissions.includes("buy_seats"),
    invite: user.orgPermissions.includes("invite_learners"),
    reports: user.orgPermissions.includes("view_reports"),
    settings: user.orgPermissions.includes("org_settings"),
  };
  const hiddenTabs = can.reports ? [] : ["reports"];
  const asked: Tab = (TABS as readonly string[]).includes(query.tab ?? "") ? (query.tab as Tab) : "seats";
  const tab: Tab = asked === "reports" && !can.reports ? "seats" : asked;
  if (tab === "reports") {
    const report = await clientReport(user);
    return (
      <>
        <PortalHeader title="Organisation portal" name={user.name} roles={user.roles} portal="client" active={tab} hiddenTabs={hiddenTabs} />
        <ReferralGate />
        <main id="main" className="mx-auto grid max-w-6xl gap-6 px-4 py-8">
          <ProgressReportView report={report} />
        </main>
      </>
    );
  }
  const data = await clientPortal(user);
  return (
    <>
      <PortalHeader title="Organisation portal" name={data.name} roles={data.roles} portal="client" active={tab} hiddenTabs={hiddenTabs} />
      <ReferralGate />
      <main id="main" className="mx-auto grid max-w-6xl gap-6 px-4 py-8">
        {tab === "seats" ? (
        <section aria-labelledby="seat-summary-heading" className="card grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="seat-summary-heading" className="text-xl font-semibold text-navy">
              Your seats
            </h2>
            {can.invite || can.buy ? (
              <div className="flex flex-wrap gap-2">
                {can.invite ? <InviteStudents targets={data.inviteTargets} /> : null}
                {can.buy ? <BuySeats courses={data.courses} openFor={query.buy} /> : null}
              </div>
            ) : null}
          </div>
          <dl className="grid gap-3 sm:grid-cols-3">
            <SeatStat label="Purchased" value={data.seatSummary.purchased} />
            <SeatStat
              label="Active"
              value={data.seatSummary.active}
              hint={`${data.seatSummary.accepted} accepted · ${data.seatSummary.waiting} waiting to accept`}
            />
            <SeatStat
              label="Unused"
              value={data.seatSummary.unused}
              hint={data.seatSummary.lapsed ? `${data.seatSummary.lapsed} more lapsed unused` : "Ready to invite students"}
            />
          </dl>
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
                          {can.buy && person.enrolmentId && person.status === "accepted" && person.canExtend ? (
                            <ExtendPay
                              id={person.enrolmentId}
                              learner={person.name}
                              endpoint="/api/client"
                              body={{ action: "extend", courseSlug: person.courseSlug, enrolmentIds: [person.enrolmentId] }}
                              monthPriceCents={person.extensionPriceCents}
                              defaultMonths={person.additionalMonths}
                            />
                          ) : null}
                          {can.invite && person.status === "invited" ? (
                            <div className="flex flex-wrap justify-end gap-2">
                              <ActionForm endpoint="/api/client" body={{ action: "resend", assignmentId: person.id }} label="Resend" pendingLabel="Sending…" variant="secondary" compact />
                              <ActionForm endpoint="/api/client" body={{ action: "cancel", assignmentId: person.id }} label="Cancel invite" confirmText="Cancel this invite and free the seat?" variant="secondary" compact />
                            </div>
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
          {can.settings ? (
            <ActionForm endpoint="/api/client" body={{ action: "billing" }} label="Save billing email">
              <div>
                <label htmlFor="email">Billing email</label>
                <input id="email" name="email" type="email" defaultValue={data.organisation.billingEmail} required />
              </div>
            </ActionForm>
          ) : (
            <p>
              Billing email: <strong>{data.organisation.billingEmail || "not set"}</strong>
            </p>
          )}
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
              <li key={admin.id} className="py-1">
                {admin.name} ({admin.username}){admin.id === user.id ? " · you" : ""}
              </li>
            ))}
          </ul>
          <p>
            <Link href="/profile?section=organisation">
              {can.settings ? "Add admins and set what each can do" : "See each admin's permissions"}
            </Link>{" "}
            on your profile.
          </p>
        </section>
        ) : null}
      </main>
    </>
  );
}

function SeatStat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-xl border border-line bg-paper px-4 py-3">
      <dt className="text-sm font-semibold text-ink/75">{label}</dt>
      <dd className="text-3xl font-semibold text-navy tabular-nums">{value}</dd>
      {hint ? <dd className="text-sm text-ink/70">{hint}</dd> : null}
    </div>
  );
}
