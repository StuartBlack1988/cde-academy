import Link from "next/link";
import { redirect } from "next/navigation";
import { ReferralGate } from "@/components/referral-gate";
import { PortalHeader } from "@/components/chrome";
import { ActionForm, AddToCartButton } from "@/components/pay-form";
import { ExtendPay } from "@/components/seat-extend";
import { LmsBadge, ProgressCell, seatDate } from "@/components/seats";
import { BuySeats, InviteStudents } from "@/components/client-seats";
import { billingHistory, cartCount, clientPortal, clientReport, libraryFor, ownsDownloads } from "@/lib/commerce";
import { LibraryPanel } from "@/components/library";
import { BillingTable } from "@/components/billing";
import { ProgressReportView } from "@/components/progress-report";
import { rands } from "@/lib/format";
import { viewer } from "@/lib/http";
import { Notice, StatusBadge, TableWrap } from "@/components/ui";

export const metadata = { title: "Organisation portal" };

export const dynamic = "force-dynamic";

const TABS = ["seats", "reports", "billing", "library"] as const;
type Tab = (typeof TABS)[number];

export default async function ClientPage({ searchParams }: { searchParams: Promise<{ tab?: string; buy?: string; paid?: string; invoiceError?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  if (!user.roles.includes("client")) redirect(user.mfaHeld.includes("client") ? "/mfa?next=/client" : "/choose-portal");
  const query = await searchParams;
  // The Payments tab is now Billing.
  if (query.tab === "payments") redirect("/client?tab=billing");
  const can = {
    buy: user.orgPermissions.includes("buy_seats"),
    invite: user.orgPermissions.includes("invite_learners"),
    reports: user.orgPermissions.includes("view_reports"),
    settings: user.orgPermissions.includes("org_settings"),
  };
  // The Library tab shows once they own a download themselves.
  const hasLibrary = await ownsDownloads(user.id);
  const hiddenTabs = [...(can.reports ? [] : ["reports"]), ...(hasLibrary ? [] : ["library"])];
  const asked: Tab = (TABS as readonly string[]).includes(query.tab ?? "") ? (query.tab as Tab) : "seats";
  const tab: Tab = (asked === "reports" && !can.reports) || (asked === "library" && !hasLibrary) ? "seats" : asked;
  if (tab === "library") {
    const items = await libraryFor(user);
    return (
      <>
        <PortalHeader title="Organisation portal" name={user.name} roles={user.roles} portal="client" active={tab} hiddenTabs={hiddenTabs} cartCount={await cartCount(user, undefined)} />
        <ReferralGate />
        <main id="main" className="mx-auto grid max-w-6xl gap-6 px-4 py-8">
          <LibraryPanel items={items} />
        </main>
      </>
    );
  }
  if (tab === "reports") {
    const report = await clientReport(user);
    return (
      <>
        <PortalHeader title="Organisation portal" name={user.name} roles={user.roles} portal="client" active={tab} hiddenTabs={hiddenTabs} cartCount={await cartCount(user, undefined)} />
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
      <PortalHeader title="Organisation portal" name={data.name} roles={data.roles} portal="client" active={tab} hiddenTabs={hiddenTabs} cartCount={await cartCount(user, undefined)} />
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
        {tab === "seats" && query.paid ? (
          <Notice tone="success">Thank you. Once Payfast confirms the payment, the new hold date shows below. This usually takes a minute.</Notice>
        ) : null}
        {tab === "seats" && data.holds.length ? (
        <section aria-labelledby="holds-heading" className="card grid gap-4">
          <div>
            <h2 id="holds-heading" className="text-xl font-semibold text-navy">
              Seat holds
            </h2>
            <p className="text-sm text-ink/75">
              Seats nobody has taken up yet (never assigned, or invited but not accepted) are held until the date shown. After that, those invitations
              lapse and the seats can&apos;t be given out. Seats already accepted aren&apos;t affected.
            </p>
            <p className="mt-1 text-sm text-ink/75">
              In the last month before a hold date you can extend the hold on a course&apos;s seats by {data.holdExtension.months}{" "}
              {data.holdExtension.months === 1 ? "month" : "months"}
              {data.holdExtension.feeCents
                ? ` for a once-off admin fee of ${rands(data.holdExtension.feeCents)}, however many seats it covers.`
                : " at no cost."}{" "}
              An extension counts on from the hold date shown. If a hold has lapsed, you can reinstate it
              {data.holdExtension.reinstatementFeeCents ? ` for an admin fee of ${rands(data.holdExtension.reinstatementFeeCents)}` : " at no cost"}: the
              seats are back as soon as it is paid, held for the full {data.holdExtension.months} {data.holdExtension.months === 1 ? "month" : "months"} from
              that day.{" "}
              <Link href="/terms#seats">Seat hold terms</Link>
            </p>
          </div>
          <TableWrap label="Seat holds">
            <table>
              <thead>
                <tr>
                  <th>Course</th>
                  <th className="num">Not assigned</th>
                  <th className="num">Awaiting acceptance</th>
                  <th>Held until</th>
                  <th>Time left</th>
                  <th><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {data.holds.map((hold) => {
                  const days = Math.ceil((new Date(hold.firstHoldUntil).getTime() - Date.now()) / 86_400_000);
                  const seatsLabel = (seats: number) => `${seats} ${seats === 1 ? "seat" : "seats"}`;
                  const priced = (cents: number) => (cents ? ` · ${rands(cents)}` : "");
                  return (
                    <tr key={hold.courseId}>
                      <td className="font-semibold text-navy">{hold.courseTitle}</td>
                      <td className="num">{hold.unused}</td>
                      <td className="num">{hold.waiting}</td>
                      <td className="whitespace-nowrap">
                        {seatDate(hold.firstHoldUntil)}
                        {hold.lastHoldUntil !== hold.firstHoldUntil ? (
                          <div className="text-xs text-ink/70">Some until {seatDate(hold.lastHoldUntil)}</div>
                        ) : null}
                      </td>
                      <td>
                        {hold.lapsed ? (
                          <StatusBadge status="lapsed" prefix="Hold" />
                        ) : days <= 0 ? (
                          <span className="text-ink/70">Some lapsed</span>
                        ) : (
                          <span className={days <= 30 ? "font-semibold text-amber-800" : ""}>
                            {days <= 1 ? "Ends today" : days < 60 ? `${days} days` : `About ${Math.round(days / 30)} months`}
                          </span>
                        )}
                      </td>
                      <td>
                        {can.buy ? (
                          <div className="grid justify-items-end gap-2">
                            {hold.extendSeats > 0 ? (
                              <HoldButton
                                feeCents={data.holdExtension.feeCents}
                                courseId={hold.courseId}
                                holdAction="extend"
                                body={{ action: "extend-hold", courseId: hold.courseId }}
                                label={`Extend hold on ${seatsLabel(hold.extendSeats)}${priced(data.holdExtension.feeCents)}`}
                                pendingLabel="Extending…"
                              />
                            ) : null}
                            {hold.reinstateSeats > 0 ? (
                              <HoldButton
                                feeCents={data.holdExtension.reinstatementFeeCents}
                                courseId={hold.courseId}
                                holdAction="reinstate"
                                body={{ action: "reinstate-hold", courseId: hold.courseId }}
                                label={`Reinstate hold on ${seatsLabel(hold.reinstateSeats)}${priced(data.holdExtension.reinstatementFeeCents)}`}
                                pendingLabel="Reinstating…"
                              />
                            ) : null}
                            {hold.extendSeats === 0 && hold.reinstateSeats === 0 && hold.extendFrom ? (
                              <span className="whitespace-nowrap text-xs text-ink/70">You can extend from {seatDate(hold.extendFrom)}</span>
                            ) : null}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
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
                        {person.accessEndsAt ? seatDate(person.accessEndsAt) : <span className="text-ink/75">—</span>}
                        {person.lmsAccess === "refunded" || person.lmsAccess === "time_ended" || person.lmsAccess === "completed" ? (
                          <div className="mt-1">
                            <StatusBadge status={person.lmsAccess} prefix="Ended because" />
                          </div>
                        ) : null}
                      </td>
                      <td>
                        <div className="grid justify-items-end gap-2">
                          {can.buy && person.enrolmentId && person.accessEndsAt && person.status === "accepted" && person.canExtend ? (
                            <ExtendPay
                              id={person.enrolmentId}
                              learner={person.name}
                              line={{ lineType: "org_extension", courseSlug: person.courseSlug, enrolmentIds: [person.enrolmentId] }}
                              monthPriceCents={person.extensionPriceCents}
                              lapsedFeeCents={person.lapsedExtensionFeeCents}
                              defaultMonths={person.additionalMonths}
                              endsAt={person.accessEndsAt}
                            />
                          ) : null}
                          {can.invite && person.status === "invited" ? (
                            <div className="flex flex-wrap justify-end gap-2">
                              <ActionForm endpoint="/api/client" body={{ action: "resend", assignmentId: person.id }} label="Resend" accessibleLabel={`Resend the invite to ${person.name}`} pendingLabel="Sending…" variant="secondary" compact />
                              <ActionForm endpoint="/api/client" body={{ action: "cancel", assignmentId: person.id }} label="Cancel invite" accessibleLabel={`Cancel the invite to ${person.name}`} confirm={{ title: `Cancel the invite to ${person.name}?`, body: "The seat is freed for someone else.", confirmLabel: "Cancel invite", cancelLabel: "Keep invite", destructive: true }} variant="secondary" compact />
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
        {tab === "billing" ? (
        <section id="billing" className="card grid gap-4">
          <div>
            <h2 className="text-xl font-semibold text-navy">Billing</h2>
            <p className="text-sm text-ink/75">
              Everything your organisation has paid for, and any refunds we&apos;ve paid back. Invoices are emailed to{" "}
              <strong>{data.organisation.billingEmail || "your billing email (not set yet)"}</strong>
              {can.settings ? (
                <>
                  {" "}
                  — <Link href="/profile?section=organisation">change it on your profile</Link>.
                </>
              ) : (
                "."
              )}
            </p>
          </div>
          {query.invoiceError ? <Notice tone="error">{query.invoiceError}</Notice> : null}
          <BillingTable rows={await billingHistory({ organisationId: user.organisationId as string })} emptyText="Nothing has been billed to your organisation yet." />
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

/** Extend or reinstate a seat hold: into the cart when there is a fee, straight away when there isn't. */
function HoldButton({
  feeCents,
  courseId,
  holdAction,
  body,
  label,
  pendingLabel,
}: {
  feeCents: number;
  courseId: string;
  holdAction: "extend" | "reinstate";
  body: Record<string, unknown>;
  label: string;
  pendingLabel: string;
}) {
  return feeCents ? (
    <AddToCartButton label={`Add to cart: ${label.charAt(0).toLowerCase()}${label.slice(1)}`} line={{ lineType: "hold_extension", courseId, holdAction }} variant="secondary" className="justify-items-end" />
  ) : (
    <ActionForm endpoint="/api/client" body={body} label={label} pendingLabel={pendingLabel} variant="secondary" compact />
  );
}
