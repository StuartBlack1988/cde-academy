import { redirect } from "next/navigation";
import { PortalHeader, PortalNav, rands } from "@/components/chrome";
import { ActionForm, PayButton } from "@/components/pay-form";
import { SeatBuy } from "@/components/seat-buy";
import { clientPortal } from "@/lib/commerce";
import { viewer } from "@/lib/http";

export const dynamic = "force-dynamic";

export default async function ClientPage() {
  const user = await viewer();
  if (!user) redirect("/login");
  if (!user.roles.includes("client")) redirect("/choose-portal");
  const data = await clientPortal(user);
  return (
    <>
      <PortalHeader title="Client portal" name={data.name} roles={data.roles} />
      <PortalNav current="client" />
      <main className="mx-auto grid max-w-5xl gap-6 px-4 py-8">
        <section id="seats" className="card grid gap-4">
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
                {pool.courseTitle}: {pool.seatsLeft} left, accept by {new Date(pool.holdUntil).toLocaleDateString("en-ZA")}, {pool.accessMonths} months once accepted
              </p>
              {pool.seatsLeft > 0 ? (
                <ActionForm endpoint="/api/client" body={{ action: "invite", poolId: pool.id }} label="Send invite">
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
        <section id="people" className="card">
          <h2 className="text-xl font-semibold text-navy">People</h2>
          {data.people.length === 0 ? <p className="mt-2">Invited and accepted learners will show here. Progress is the last saved figure, not a live call.</p> : null}
          <table>
            <thead>
              <tr>
                <th>Person</th>
                <th>Course</th>
                <th>Status</th>
                <th>Progress</th>
                <th>Access</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((person) => (
                <tr key={person.id}>
                  <td>
                    {person.name}
                    <div className="text-sm">{person.email}</div>
                  </td>
                  <td>{person.courseTitle}</td>
                  <td>{person.status === "invited" ? "Invited — starts when accepted" : person.status}</td>
                  <td>{person.progress === null ? "—" : `${person.progress}%`}</td>
                  <td>
                    {person.lmsAccess === "refunded" || person.lmsAccess === "time_ended" || person.lmsAccess === "completed"
                      ? person.lmsAccess.replaceAll("_", " ")
                      : person.accessEndsAt
                        ? new Date(person.accessEndsAt).toLocaleDateString("en-ZA")
                        : "—"}
                  </td>
                  <td className="grid gap-2">
                    {person.status === "invited" ? (
                      <>
                        <ActionForm endpoint="/api/client" body={{ action: "cancel", assignmentId: person.id }} label="Cancel invite" confirmText="Cancel this invite and free the seat?" />
                        <ActionForm endpoint="/api/client" body={{ action: "resend", assignmentId: person.id }} label="Resend" />
                      </>
                    ) : null}
                    {person.canRefund && person.enrolmentId ? (
                      <ActionForm
                        endpoint="/api/client"
                        body={{ action: "refund", enrolmentId: person.enrolmentId }}
                        label={`Request refund ${rands(person.refundAmountCents)}`}
                        confirmText="Request a refund for this person only?"
                      />
                    ) : null}
                    {person.enrolmentId && person.status === "accepted" && person.lmsAccess !== "refunded" ? (
                      <PayButton
                        label="Extend 1 month"
                        endpoint="/api/client"
                        body={{ action: "extend", courseSlug: person.courseSlug, enrolmentIds: [person.enrolmentId], months: 1 }}
                      />
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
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
                {order.type.replaceAll("_", " ")} · {rands(order.amountCents)} · {order.status}
                {order.status === "paid" && order.provisionStatus !== "complete" ? " · access is being prepared" : ""}
              </li>
            ))}
          </ul>
          <h3 className="font-semibold">Client admins</h3>
          <ul>
            {data.admins.map((admin) => (
              <li key={admin.id} className="flex items-center justify-between gap-3 py-1">
                <span>
                  {admin.name} ({admin.username})
                </span>
                {admin.id !== user.id ? (
                  <ActionForm endpoint="/api/client" body={{ action: "admin-remove", userId: admin.id }} label="Remove" confirmText={`Remove ${admin.name} as a client admin?`} danger />
                ) : null}
              </li>
            ))}
          </ul>
          <ActionForm endpoint="/api/client" body={{ action: "admin-invite" }} label="Invite a client admin">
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
      </main>
    </>
  );
}

