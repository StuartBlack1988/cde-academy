/** Invoicing paid checkouts in Xero (one invoice per party billed) and emailing the receipt. */
import { loadUser } from "../accounts";
import { decryptString } from "../crypto";
import { admin, logIfFailed, must } from "../db";
import { paymentReceivedEmail } from "../emails";
import { internal } from "../errors";
import { sendMail } from "../mailer";
import { gaveUp } from "../retry";
import { createPaidInvoice, downloadsAccountCode, invoicePdf, upsertXeroContact } from "../xero";
import { orderNumber } from "./checkout";
import { type CheckoutInvoice, type Course, coursesById, type Order, orderTitles, orgVatNumber, plural } from "./shared";

/** Reloads an invoice row so a step that already finished is never repeated. */
async function reloadInvoice(id: string): Promise<CheckoutInvoice> {
  const { data, error } = await admin().from("checkout_invoices").select("*").eq("id", id).single();
  if (error || !data) throw new Error("Invoice not found");
  return data as CheckoutInvoice;
}

/** The orders on one invoice: the checkout's orders billed to that party, oldest first. */
export async function ordersOnInvoice(invoice: Pick<CheckoutInvoice, "checkout_id" | "bill_to_organisation_id">): Promise<Order[]> {
  let query = admin().from("orders").select("*").eq("checkout_id", invoice.checkout_id);
  query = invoice.bill_to_organisation_id ? query.eq("bill_to_organisation_id", invoice.bill_to_organisation_id) : query.is("bill_to_organisation_id", null);
  const { data, error } = await query.order("created_at").order("id");
  if (error) throw internal(error);
  return (data ?? []) as Order[];
}

function lineDescription(order: Order, title: string, course: Course | undefined): string {
  const manual = (order.payment_method ?? "payfast") !== "payfast";
  if (order.type === "manual_payment") return `${order.metadata.description ?? "Payment"}${course ? ` (${title})` : ""}`;
  if (order.type === "download_purchase") return `${title} (PDF download)`;
  if (order.type === "hold_extension") {
    return `Seat hold ${order.metadata.reinstatement ? "reinstatement" : "extension"}, ${order.metadata.months ?? 1} months: ${title}`;
  }
  return `${title} (${order.type.replaceAll("_", " ")}${manual && order.type === "seat_purchase" ? `, ${order.quantity} seats` : ""})`;
}

/** Invoice lines for one order: the order itself, then its lapsed extension admin fee if any. */
function linesFor(order: Order, title: string, course: Course | undefined) {
  const manual = (order.payment_method ?? "payfast") !== "payfast";
  // An admin-recorded payment is invoiced as one line for the amount actually agreed and received.
  const lines: { description: string; quantity: number; unitAmount: number; accountCode?: string }[] = [
    {
      description: lineDescription(order, title, course),
      quantity: manual ? 1 : order.quantity,
      unitAmount: (manual ? order.amount_cents : order.unit_amount_cents) / 100,
      ...(order.type === "download_purchase" ? { accountCode: downloadsAccountCode() } : {}),
    },
  ];
  if (!manual && order.metadata.lapsedFeeCents && order.metadata.lapsedEnrolmentIds?.length) {
    lines.push({ description: "Admin fee: extending access that had ended", quantity: order.metadata.lapsedEnrolmentIds.length, unitAmount: order.metadata.lapsedFeeCents / 100 });
  }
  return lines;
}

export async function invoiceCheckoutInvoice(invoice: CheckoutInvoice): Promise<void> {
  const fresh = await reloadInvoice(invoice.id);
  if (fresh.invoice_status === "complete") return;
  const { data: checkout, error } = await admin().from("checkouts").select("*").eq("id", fresh.checkout_id).single();
  if (error || !checkout) throw new Error("Checkout not found");
  const orders = await ordersOnInvoice(fresh);
  if (orders.length === 0) throw new Error("This invoice has no orders");
  const payer = await loadUser(checkout.payer_user_id);
  if (!payer) throw new Error("Payer not found");
  const [courses, titles] = await Promise.all([coursesById(orders.map((order) => order.course_id)), orderTitles(orders)]);

  let to = payer.email;
  let contactName = payer.name;
  let taxNumber: string | undefined;
  if (fresh.bill_to_organisation_id) {
    const { data: org } = await admin().from("organisations").select("*").eq("id", fresh.bill_to_organisation_id).single();
    if (org?.billing_email_ciphertext) {
      to = decryptString(org.billing_email_ciphertext as string);
      contactName = org.name as string;
    }
    taxNumber = orgVatNumber(org);
  }
  const contactId = await upsertXeroContact(contactName, to, taxNumber);
  if (fresh.bill_to_organisation_id) {
    await logIfFailed(admin().from("organisations").update({ xero_contact_id: contactId }).eq("id", fresh.bill_to_organisation_id), "Saving the Xero contact");
  }

  const [first, ...rest] = orders.flatMap((order) => linesFor(order, titles.get(order.id) ?? "Course", courses.get(order.course_id ?? "")));
  // An admin-recorded payment is a checkout of one order; Payfast checkouts are paid through the clearing account.
  const manualOrder = orders.find((order) => (order.payment_method ?? "payfast") !== "payfast");
  const result = await createPaidInvoice({
    contactId,
    description: first.description,
    quantity: first.quantity,
    unitAmount: first.unitAmount,
    accountCode: first.accountCode,
    extraLines: rest.length ? rest : undefined,
    // Unique per invoice: a retry finds this invoice in Xero instead of making another.
    reference: fresh.id,
    payment: manualOrder
      ? { via: "bank", date: manualOrder.paid_at ?? undefined, reference: manualOrder.payment_reference ?? undefined }
      : { via: "payfast" },
  });
  await must(
    admin()
      .from("checkout_invoices")
      .update({ invoice_status: "complete", xero_invoice_id: result.invoiceId, invoice_error: null, invoice_failures: 0, invoice_retry_at: null })
      .eq("id", fresh.id),
  );
  // Xero emails the invoice to its contact; the payer's receipt (sendCheckoutReceipt) follows
  // once every invoice of the checkout is done.
}

/** Settled: in Xero, R0 (complete from the start), or no longer retried. */
function settled(invoice: CheckoutInvoice): boolean {
  return invoice.invoice_status === "complete" || gaveUp(invoice.invoice_failures);
}

/**
 * Emails the payer one receipt for a paid checkout: every line, grouped by who it's invoiced to,
 * with every invoice attached. Sent once, when all its invoices are settled; one that stopped
 * retrying is named as to follow. Nothing for a free checkout. Returns whether it's done with
 * (sent, or nobody to send it to); false means not yet.
 */
export async function sendCheckoutReceipt(checkoutId: string): Promise<boolean> {
  const { data: checkout, error } = await admin().from("checkouts").select("*").eq("id", checkoutId).single();
  if (error || !checkout) throw internal(error ?? new Error("missing"), "Checkout not found");
  if (checkout.status !== "paid" || checkout.receipt_sent_at || checkout.amount_cents === 0) return false;
  const invoices = await must(admin().from("checkout_invoices").select("*").eq("checkout_id", checkoutId));
  if (!(invoices as CheckoutInvoice[]).every(settled)) return false;
  // Claimed first, so a parallel worker run can't send it as well.
  const { data: claimed } = await admin()
    .from("checkouts")
    .update({ receipt_sent_at: new Date().toISOString() })
    .eq("id", checkoutId)
    .is("receipt_sent_at", null)
    .select("id");
  if (!claimed?.length) return false;
  try {
    const payer = await loadUser(checkout.payer_user_id);
    if (!payer) return true;
    const { data: orderRows } = await admin().from("orders").select("*").eq("checkout_id", checkoutId).order("created_at").order("id");
    const orders = (orderRows ?? []) as Order[];
    const [courses, titles] = await Promise.all([coursesById(orders.map((order) => order.course_id)), orderTitles(orders)]);
    const orgIds = [...new Set((invoices as CheckoutInvoice[]).map((invoice) => invoice.bill_to_organisation_id).filter((id): id is string => Boolean(id)))];
    const { data: orgs } = orgIds.length ? await admin().from("organisations").select("id, name").in("id", orgIds) : { data: [] };
    const parties = (invoices as CheckoutInvoice[])
      .sort((a, b) => Number(Boolean(b.bill_to_organisation_id)) - Number(Boolean(a.bill_to_organisation_id)))
      .map((invoice) => ({
        name: invoice.bill_to_organisation_id ? ((orgs ?? []).find((org) => org.id === invoice.bill_to_organisation_id)?.name ?? "Your organisation") : payer.name,
        organisation: Boolean(invoice.bill_to_organisation_id),
        totalCents: invoice.amount_cents,
        invoiced: Boolean(invoice.xero_invoice_id) || invoice.amount_cents === 0,
        lines: orders
          .filter((order) => (order.bill_to_organisation_id ?? null) === (invoice.bill_to_organisation_id ?? null))
          .map((order) => ({ description: receiptLine(order, titles.get(order.id) ?? "Course", courses.get(order.course_id ?? "")), amountCents: order.amount_cents })),
        xeroInvoiceId: invoice.xero_invoice_id,
      }));
    const attachments: { filename: string; content: string }[] = [];
    for (const [index, party] of parties.entries()) {
      if (!party.xeroInvoiceId) continue;
      // The receipt still goes without a PDF Xero won't give; Xero emails the invoice itself too.
      const pdf = await invoicePdf(party.xeroInvoiceId).catch(() => null);
      if (pdf) attachments.push({ filename: parties.length > 1 ? `invoice-${index + 1}-${slugOf(party.name)}.pdf` : "invoice.pdf", content: pdf });
    }
    await sendMail({
      to: payer.email,
      ...paymentReceivedEmail({
        orderNumber: orderNumber(checkoutId),
        totalCents: checkout.amount_cents,
        parties,
        attachedCount: attachments.length,
        portals: [
          ...new Set(
            orders.filter((order) => order.type !== "download_purchase").map((order) => (order.organisation_id ? "client" : "student") as "client" | "student"),
          ),
        ],
        library: orders.some((order) => order.type === "download_purchase"),
      }),
      attachments: attachments.length ? attachments : undefined,
    });
    return true;
  } catch (sendError) {
    // Unclaimed again, so the next worker run tries once more.
    await logIfFailed(admin().from("checkouts").update({ receipt_sent_at: null }).eq("id", checkoutId), "Releasing a receipt claim");
    throw sendError;
  }
}

/** A receipt line in the buyer's words, e.g. "Diabetes Care: 5 seats". */
function receiptLine(order: Order, title: string, course: Course | undefined): string {
  const months = order.metadata.months ?? 1;
  switch (order.type) {
    case "seat_purchase":
      return `${title}: ${plural(order.quantity, "seat")}`;
    case "individual_extension":
      return `${title}: access extended by ${plural(months, "month")}`;
    case "org_extension":
      return `${title}: ${plural(order.metadata.enrolmentIds?.length ?? 1, "learner")} extended by ${plural(months, "month")}`;
    case "hold_extension":
      return `${title}: seat hold ${order.metadata.reinstatement ? "reinstated" : "extended"}`;
    case "manual_payment":
      return order.metadata.description ?? "Payment";
    case "download_purchase":
      return `${title} (PDF download)`;
    default:
      return `${title} (${plural(order.access_months ?? course?.access_months ?? 0, "month")} access)`;
  }
}

function slugOf(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "invoice";
}
