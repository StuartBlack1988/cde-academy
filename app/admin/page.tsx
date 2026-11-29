import { redirect } from "next/navigation";
import { PortalHeader, PortalNav, rands } from "@/components/chrome";
import { ActionForm } from "@/components/pay-form";
import { adminHome } from "@/lib/commerce";
import { viewer } from "@/lib/http";

export const dynamic = "force-dynamic";

type CourseRow = {
  id: string;
  title: string;
  summary: string;
  landing: { overview?: string; accreditation?: string };
  individual_price_cents: number;
  seat_price_cents: number;
  extension_price_cents: number;
  access_months: number;
  refund_percent: number;
  talentlms_course_id: string;
  published: boolean;
};

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string; xero?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  if (!user.roles.includes("admin")) redirect("/choose-portal");
  const query = await searchParams;
  const tab = query.tab ?? "courses";
  const data = await adminHome();
  const courses = data.courses as CourseRow[];
  return (
    <>
      <PortalHeader title="Admin portal" name={user.name} roles={user.roles} />
      <PortalNav current="admin" />
      <main className="mx-auto grid max-w-5xl gap-4 px-4 py-8">
        {query.xero ? <p className="card">Xero is connected. VAT follows that organisation.</p> : null}
        {tab === "courses"
          ? courses.map((course) => (
              <section key={course.id} className="card">
                <ActionForm endpoint="/api/admin" body={{ action: "course" }} label="Save course">
                  <input type="hidden" name="id" value={course.id} />
                  <Field name="title" label="Title" defaultValue={course.title} />
                  <Field name="summary" label="Summary" defaultValue={course.summary} />
                  <Field name="overview" label="Overview" defaultValue={course.landing?.overview ?? ""} />
                  <Field name="accreditation" label="Accreditation" defaultValue={course.landing?.accreditation ?? ""} />
                  <Field name="individualPriceCents" label="Individual price (cents)" defaultValue={String(course.individual_price_cents)} />
                  <Field name="seatPriceCents" label="Seat price (cents)" defaultValue={String(course.seat_price_cents)} />
                  <Field name="extensionPriceCents" label="Extension price per month (cents)" defaultValue={String(course.extension_price_cents)} />
                  <Field name="accessMonths" label="Access months" defaultValue={String(course.access_months)} />
                  <Field name="refundPercent" label="Partial refund percent" defaultValue={String(course.refund_percent)} />
                  <Field name="talentlmsCourseId" label="TalentLMS course id" defaultValue={course.talentlms_course_id} />
                  <div>
                    <label htmlFor={`published-${course.id}`}>Published</label>
                    <select id={`published-${course.id}`} name="published" defaultValue={course.published ? "true" : "false"}>
                      <option value="true">Yes</option>
                      <option value="false">No</option>
                    </select>
                  </div>
                </ActionForm>
              </section>
            ))
          : null}
        {tab === "orders" ? (
          <section className="card">
            <h2 className="text-xl font-semibold text-navy">Orders</h2>
            <table>
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Access</th>
                  <th>Invoice</th>
                </tr>
              </thead>
              <tbody>
                {(data.orders as { id: string; type: string; amount_cents: number; status: string; provision_status: string; invoice_status: string; xero_invoice_id: string | null }[]).map((order) => (
                  <tr key={order.id}>
                    <td>{order.type.replaceAll("_", " ")}</td>
                    <td>{rands(order.amount_cents)}</td>
                    <td>{order.status}</td>
                    <td>{order.provision_status}</td>
                    <td>{order.xero_invoice_id ?? order.invoice_status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <h3 className="mt-6 font-semibold">Free months</h3>
            <ActionForm endpoint="/api/admin" body={{ action: "months" }} label="Add free months">
              <Field name="enrolmentId" label="Enrolment id" />
              <Field name="months" label="Months" defaultValue="1" />
            </ActionForm>
            <h3 className="mt-6 font-semibold">Extend a seat hold</h3>
            {(data.pools as { id: string; hold_until: string; seats_left: number }[]).map((pool) => (
              <p key={pool.id}>
                {pool.id.slice(0, 8)} · {pool.seats_left} left · until {new Date(pool.hold_until).toLocaleDateString("en-ZA")}
              </p>
            ))}
            <ActionForm endpoint="/api/admin" body={{ action: "hold" }} label="Extend hold">
              <Field name="poolId" label="Seat pool id" />
              <Field name="months" label="Extra months" defaultValue="1" />
            </ActionForm>
          </section>
        ) : null}
        {tab === "refunds" ? (
          <section className="card grid gap-4">
            <h2 className="text-xl font-semibold text-navy">Refund requests</h2>
            {(data.refunds as { id: string; amount_cents: number; status: string; enrolment_id: string }[]).length === 0 ? <p>No refund requests.</p> : null}
            {(data.refunds as { id: string; amount_cents: number; status: string; enrolment_id: string }[]).map((refund) => (
              <div key={refund.id} className="grid gap-2 border-b border-line pb-3">
                <p>
                  {rands(refund.amount_cents)} · {refund.status} · enrolment {refund.enrolment_id.slice(0, 8)}
                </p>
                {refund.status === "requested" || refund.status === "processing" ? (
                  <div className="flex gap-2">
                    <ActionForm endpoint="/api/admin" body={{ action: "refund", requestId: refund.id, decision: "process" }} label="Process refund" confirmText="Send this partial refund and remove that person's access?" />
                    <ActionForm endpoint="/api/admin" body={{ action: "refund", requestId: refund.id, decision: "decline" }} label="Decline" />
                  </div>
                ) : null}
              </div>
            ))}
          </section>
        ) : null}
        {tab === "users" ? (
          <section className="card grid gap-4">
            <h2 className="text-xl font-semibold text-navy">Users</h2>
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
                    <td>{person.roles.join(", ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ActionForm endpoint="/api/admin" body={{ action: "invite-admin" }} label="Invite an admin">
              <Field name="name" label="Name" />
              <Field name="email" label="Email" />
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
              <Field name="seatHoldMonths" label="Seat hold in months" defaultValue={String(data.settings.seat_hold_months)} />
              <Field name="clearingCode" label="Payfast clearing account code" defaultValue={data.settings.xero_clearing_account_code} />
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

function Field({ name, label, defaultValue = "" }: { name: string; label: string; defaultValue?: string }) {
  return (
    <div>
      <label htmlFor={name}>{label}</label>
      <input id={name} name={name} defaultValue={defaultValue} />
    </div>
  );
}
