/** Billing history and invoice links for students and organisations. */
import { type AppUser } from "../accounts";
import { admin } from "../db";
import { orderNumber } from "./checkout";
import { coursesById, humaniseType, invoiceForOrder, invoicesForOrders, type Order, plural, reloadOrder } from "./shared";

// ---- Billing history (organisation and student portals) ----

export type BillingRow = {
  id: string;
  kind: "order" | "refund";
  date: string;
  /** e.g. "Organisational seat purchase · 5 seats". */
  title: string;
  /** The payment it was part of, e.g. "3F2A9C1B"; lines of one payment share it. Null for refunds. */
  orderNumber: string | null;
  courseTitle: string;
  /** Negative for money paid back. */
  amountCents: number;
  /** Payment status for orders, refund status for refunds. */
  status: string;
  /** What the order is for has been set up (seats, access, hold), or the refund's Xero credit note is recorded. */
  fulfilment: "done" | "in_progress" | "failed" | "not_applicable";
  /** Order ID with a Xero invoice behind it, for the View invoice button. */
  invoiceOrderId: string | null;
  invoiceStatus: "ready" | "preparing" | "none";
};

const BILLING_KINDS: Record<string, string> = {
  individual_enrolment: "Course enrolment",
  seat_purchase: "Organisational seat purchase",
  individual_extension: "Access extension",
  org_extension: "Access extension for learners",
  hold_extension: "Seat hold extension",
};

/** Abandoned checkouts aren't billing; only show one still waiting on Payfast for this long. */
const PENDING_SHOWN_MS = 24 * 60 * 60 * 1000;

/**
 * Everything invoiced to an organisation, or to a person (what they paid for and kept on their own
 * invoice), newest first: each line with its payment status, invoice and what it set up, and
 * refunds paid back. An organisation admin's own course invoiced to the organisation is the
 * organisation's.
 */
export async function billingHistory(scope: { organisationId: string } | { userId: string }): Promise<BillingRow[]> {
  const ordersQuery = admin().from("orders").select("*").order("created_at", { ascending: false }).limit(300);
  const { data: orderRows } =
    "organisationId" in scope
      ? await ordersQuery.eq("bill_to_organisation_id", scope.organisationId)
      : await ordersQuery.eq("payer_user_id", scope.userId).is("bill_to_organisation_id", null);
  const orders = ((orderRows ?? []) as (Order & { created_at: string })[]).filter(
    (order) => order.status !== "pending" || Date.now() - new Date(order.created_at).getTime() < PENDING_SHOWN_MS,
  );
  const orderIds = orders.map((order) => order.id);
  const invoices = await invoicesForOrders(orders);
  // Refunds belong to the order that paid for the enrolment.
  const { data: enrolments } = orderIds.length
    ? await admin().from("enrolments").select("id, order_id, course_id").in("order_id", orderIds)
    : { data: [] as Record<string, unknown>[] };
  const enrolmentIds = (enrolments ?? []).map((row) => row.id as string);
  const [{ data: refunds }, { data: recorded }] = await Promise.all([
    enrolmentIds.length
      ? admin().from("refund_requests").select("*").in("enrolment_id", enrolmentIds).order("created_at", { ascending: false })
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    orderIds.length ? admin().from("order_refunds").select("*").in("order_id", orderIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  const courseOfOrder = new Map(orders.map((order) => [order.id, order.course_id]));
  const courses = await coursesById([...orders.map((order) => order.course_id), ...(enrolments ?? []).map((row) => row.course_id as string)]);
  const courseOfEnrolment = new Map((enrolments ?? []).map((row) => [row.id as string, row.course_id as string]));
  const title = (id: string | undefined) => (id ? (courses.get(id)?.title ?? "Course") : "Course");

  const orderRowsOut: BillingRow[] = orders.map((order) => {
    const months = order.metadata?.months ?? order.quantity;
    const count =
      order.type === "seat_purchase"
        ? plural(order.quantity, "seat")
        : order.type === "org_extension"
          ? `${plural(months, "month")} × ${plural(order.metadata?.enrolmentIds?.length ?? 1, "learner")}`
          : order.type === "hold_extension"
            ? `${plural((order.metadata?.unused ?? 0) + (order.metadata?.waiting ?? 0), "seat")} · ${plural(months, "month")}`
            : order.type === "manual_payment"
              ? ""
            : order.type === "individual_extension"
              ? plural(months, "month")
              : order.access_months
                ? `${plural(order.access_months, "month")} access`
                : "";
    const paid = order.status === "paid";
    const manual = (order.payment_method ?? "payfast") !== "payfast";
    const label =
      order.type === "manual_payment"
        ? (order.metadata?.description ?? "Payment")
        : order.metadata?.reinstatement
          ? "Seat hold reinstatement"
          : (BILLING_KINDS[order.type] ?? humaniseType(order.type));
    return {
      id: order.id,
      kind: "order",
      date: order.paid_at ?? order.created_at,
      title: `${label}${count ? ` · ${count}` : ""}${manual ? ` · paid by ${order.payment_method === "eft" ? "EFT" : order.payment_method}` : ""}`,
      orderNumber: order.checkout_id ? orderNumber(order.checkout_id) : null,
      courseTitle: title(order.course_id ?? undefined),
      amountCents: order.amount_cents,
      status: order.status,
      fulfilment: !paid ? "not_applicable" : order.provision_status === "complete" ? "done" : order.provision_status === "failed" ? "failed" : "in_progress",
      invoiceOrderId: invoices.get(order.id)?.xero_invoice_id ? order.id : null,
      invoiceStatus: invoices.get(order.id)?.xero_invoice_id ? "ready" : paid && order.amount_cents > 0 ? "preparing" : "none",
    };
  });
  const refundRowsOut: BillingRow[] = (refunds ?? []).map((refund) => ({
    id: refund.id as string,
    kind: "refund",
    date: (refund.resolved_at as string | null) ?? (refund.created_at as string),
    title: "Refund",
    orderNumber: null,
    courseTitle: title(courseOfEnrolment.get(refund.enrolment_id as string)),
    amountCents: -(refund.amount_cents as number),
    status: refund.status as string,
    fulfilment:
      refund.status !== "processed"
        ? "not_applicable"
        : refund.credit_status === "complete"
          ? "done"
          : refund.credit_status === "failed"
            ? "failed"
            : "in_progress",
    invoiceOrderId: null,
    invoiceStatus: "none",
  }));
  const recordedRowsOut: BillingRow[] = (recorded ?? []).map((refund) => ({
    id: refund.id as string,
    kind: "refund",
    date: refund.refunded_at as string,
    title: refund.method === "bank_transfer" ? "Refund · paid to your bank account" : "Refund",
    orderNumber: null,
    courseTitle: title(courseOfOrder.get(refund.order_id as string) ?? undefined),
    amountCents: -(refund.amount_cents as number),
    status: "processed",
    fulfilment: refund.credit_status === "complete" ? "done" : refund.credit_status === "failed" ? "failed" : "in_progress",
    invoiceOrderId: null,
    invoiceStatus: "none",
  }));
  return [...orderRowsOut, ...refundRowsOut, ...recordedRowsOut].sort((a, b) => b.date.localeCompare(a.date));
}

/**
 * Whether this person may open the invoice an order is on: an admin of the organisation it's
 * invoiced to, the payer when it's invoiced to them, or a site admin.
 */
export async function invoiceForViewer(user: AppUser, orderId: string): Promise<string> {
  const order = await reloadOrder(orderId);
  const allowed =
    user.roles.includes("admin") ||
    (order.bill_to_organisation_id
      ? user.organisationId === order.bill_to_organisation_id && user.roles.includes("client")
      : order.payer_user_id === user.id);
  if (!allowed) throw new Error("Order not found");
  const invoice = await invoiceForOrder(order);
  if (!invoice?.xero_invoice_id) throw new Error("The invoice for this payment isn't ready yet.");
  return invoice.xero_invoice_id;
}
