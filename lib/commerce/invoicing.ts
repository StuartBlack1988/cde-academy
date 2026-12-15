/** Invoicing paid orders in Xero and emailing the receipt. */
import { loadUser } from "../accounts";
import { decryptString } from "../crypto";
import { admin, logIfFailed, must } from "../db";
import { paymentReceivedEmail } from "../emails";
import { sendMail } from "../mailer";
import { createPaidInvoice, upsertXeroContact } from "../xero";
import { courseById, type Order, orgVatNumber, reloadOrder } from "./shared";

export async function invoiceOrder(order: Order): Promise<void> {
  const fresh = await reloadOrder(order.id);
  if (fresh.invoice_status === "complete") return;
  const payer = await loadUser(fresh.payer_user_id);
  if (!payer) throw new Error("Payer not found");
  const course = await courseById(fresh.course_id);
  let to = payer.email;
  let contactName = payer.name;
  let taxNumber: string | undefined;
  if (fresh.organisation_id) {
    const { data: org } = await admin().from("organisations").select("*").eq("id", fresh.organisation_id).single();
    if (org?.billing_email_ciphertext) {
      to = decryptString(org.billing_email_ciphertext as string);
      contactName = org.name as string;
    }
    taxNumber = orgVatNumber(org);
  }
  const contactId = await upsertXeroContact(contactName, to, taxNumber);
  if (fresh.organisation_id) {
    await logIfFailed(admin().from("organisations").update({ xero_contact_id: contactId }).eq("id", fresh.organisation_id), "Saving the Xero contact");
  }
  const manual = (fresh.payment_method ?? "payfast") !== "payfast";
  const description =
    fresh.type === "manual_payment"
      ? `${fresh.metadata.description ?? "Payment"}${course ? ` (${course.title})` : ""}`
      : fresh.type === "hold_extension"
        ? `Seat hold ${fresh.metadata.reinstatement ? "reinstatement" : "extension"}, ${fresh.metadata.months ?? 1} months: ${course.title}`
        : `${course.title} (${fresh.type.replaceAll("_", " ")}${manual && fresh.type === "seat_purchase" ? `, ${fresh.quantity} seats` : ""})`;
  const invoice = await createPaidInvoice({
    contactId,
    description,
    // An admin-recorded payment is invoiced as one line for the amount actually agreed and received.
    quantity: manual ? 1 : fresh.quantity,
    unitAmount: (manual ? fresh.amount_cents : fresh.unit_amount_cents) / 100,
    extraLines:
      !manual && fresh.metadata.lapsedFeeCents && fresh.metadata.lapsedEnrolmentIds?.length
        ? [{ description: "Admin fee: extending access that had ended", quantity: fresh.metadata.lapsedEnrolmentIds.length, unitAmount: fresh.metadata.lapsedFeeCents / 100 }]
        : undefined,
    reference: fresh.id,
    payment: manual
      ? { via: "bank", date: fresh.paid_at ?? undefined, reference: fresh.payment_reference ?? undefined }
      : { via: "payfast" },
  });
  // If this fails the next run finds the invoice in Xero by its reference instead of making another.
  await must(
    admin()
      .from("orders")
      .update({ invoice_status: "complete", xero_invoice_id: invoice.invoiceId, invoice_error: null, invoice_failures: 0, invoice_retry_at: null })
      .eq("id", fresh.id),
  );
  await sendMail({
    to,
    ...paymentReceivedEmail({
      courseTitle: course.title,
      orderType: fresh.type,
      quantity: fresh.quantity,
      amountCents: fresh.amount_cents,
      invoiceAttached: Boolean(invoice.pdfBase64),
      forOrganisation: Boolean(fresh.organisation_id),
    }),
    attachments: invoice.pdfBase64 ? [{ filename: "invoice.pdf", content: invoice.pdfBase64 }] : undefined,
  });
}
