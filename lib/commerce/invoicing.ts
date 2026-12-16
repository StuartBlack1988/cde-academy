/** Invoicing paid checkouts in Xero (one invoice per party billed) and emailing the receipt. */
import { loadUser } from "../accounts";
import { decryptString } from "../crypto";
import { admin, logIfFailed, must } from "../db";
import { paymentReceivedEmail } from "../emails";
import { internal } from "../errors";
import { sendMail } from "../mailer";
import { createPaidInvoice, upsertXeroContact } from "../xero";
import { type CheckoutInvoice, type Course, coursesById, type Order, orgVatNumber } from "./shared";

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

function lineDescription(order: Order, course: Course | undefined): string {
  const manual = (order.payment_method ?? "payfast") !== "payfast";
  const title = course?.title ?? "Course";
  if (order.type === "manual_payment") return `${order.metadata.description ?? "Payment"}${course ? ` (${title})` : ""}`;
  if (order.type === "hold_extension") {
    return `Seat hold ${order.metadata.reinstatement ? "reinstatement" : "extension"}, ${order.metadata.months ?? 1} months: ${title}`;
  }
  return `${title} (${order.type.replaceAll("_", " ")}${manual && order.type === "seat_purchase" ? `, ${order.quantity} seats` : ""})`;
}

/** Invoice lines for one order: the order itself, then its lapsed extension admin fee if any. */
function linesFor(order: Order, course: Course | undefined) {
  const manual = (order.payment_method ?? "payfast") !== "payfast";
  // An admin-recorded payment is invoiced as one line for the amount actually agreed and received.
  const lines = [
    {
      description: lineDescription(order, course),
      quantity: manual ? 1 : order.quantity,
      unitAmount: (manual ? order.amount_cents : order.unit_amount_cents) / 100,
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
  const courses = await coursesById(orders.map((order) => order.course_id));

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

  const [first, ...rest] = orders.flatMap((order) => linesFor(order, courses.get(order.course_id)));
  // An admin-recorded payment is a checkout of one order; Payfast checkouts are paid through the clearing account.
  const manualOrder = orders.find((order) => (order.payment_method ?? "payfast") !== "payfast");
  const result = await createPaidInvoice({
    contactId,
    description: first.description,
    quantity: first.quantity,
    unitAmount: first.unitAmount,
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
  const lead = orders[0];
  await sendMail({
    to,
    ...paymentReceivedEmail({
      courseTitle: courses.get(lead.course_id)?.title ?? "Course",
      orderType: lead.type,
      quantity: lead.quantity,
      amountCents: fresh.amount_cents,
      invoiceAttached: Boolean(result.pdfBase64),
      forOrganisation: Boolean(fresh.bill_to_organisation_id),
    }),
    attachments: result.pdfBase64 ? [{ filename: "invoice.pdf", content: result.pdfBase64 }] : undefined,
  });
}
