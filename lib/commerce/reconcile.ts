/** Payments and refunds an admin records outside Payfast (EFT, cash, bank refunds). */
import { canExtend } from "../access";
import { type AppUser, loadUser, loadUsers } from "../accounts";
import { decryptString } from "../crypto";
import { admin, logIfFailed, must } from "../db";
import { refundProcessedEmail } from "../emails";
import { forLog, internal } from "../errors";
import { sendMail } from "../mailer";
import { createCreditNote, upsertXeroContact } from "../xero";
import { assertCanEnrol } from "./pricing";
import { extendablePools } from "./holds";
import { revokeEnrolment } from "./learners";
import { revokeEntitlements } from "./library";
import { assertRole, courseById, type Enrolment, enrolmentFor, invoiceForOrder, messageOf, type Order, orderTitle, orgVatNumber, reloadOrder, settings, snapshot, startCheckout } from "./shared";

// ---- Manual reconciliation (admin Billing tab) ----

export type ManualPaymentInput = {
  payer: { organisationId: string } | { userId: string };
  kind: "seat_purchase" | "individual_enrolment" | "individual_extension" | "hold_extension" | "manual_payment";
  courseId: string;
  /** Seats for a seat purchase, months for an extension. */
  quantity?: number;
  /** For a payment-only record: what it was for. */
  description?: string;
  amountCents: number;
  method: "eft" | "cash" | "other";
  paidAt: string;
  reference?: string;
  note?: string;
};

/**
 * Records a payment received outside Payfast (EFT, cash) as a paid order. The background worker
 * then sets up what it's for, exactly as for a Payfast payment, and invoices it in Xero with the
 * payment against the bank account, dated and referenced as received, for bank reconciliation.
 */
export async function recordManualPayment(actor: AppUser, input: ManualPaymentInput): Promise<string> {
  assertRole(actor, "admin");
  if (!Number.isInteger(input.amountCents) || input.amountCents < 0 || input.amountCents > 100_000_000) throw new Error("Enter the amount received.");
  const paidAt = new Date(input.paidAt);
  if (Number.isNaN(paidAt.getTime()) || paidAt.getTime() > Date.now() + 86_400_000) throw new Error("Enter the date the money arrived.");
  const course = await courseById(input.courseId);
  const isOrg = "organisationId" in input.payer;
  const metadata: Order["metadata"] = {};
  let quantity = 1;
  let accessMonths: number | null = null;
  let payerId: string;
  let organisationId: string | null = null;

  if (isOrg) {
    organisationId = (input.payer as { organisationId: string }).organisationId;
    const { data: org } = await admin().from("organisations").select("id").eq("id", organisationId).maybeSingle();
    if (!org) throw new Error("Organisation not found");
    // The order needs a person; invoices still go to the organisation's billing email.
    const { data: members } = await admin().from("organisation_members").select("user_id").eq("organisation_id", organisationId);
    const people = await loadUsers((members ?? []).map((row) => row.user_id as string));
    const contact = people.find((person) => person.roles.includes("client") && !person.deleted);
    if (!contact) throw new Error("This organisation has no admin to put the payment under. Add an organisation admin first.");
    payerId = contact.id;
  } else {
    const person = await loadUser((input.payer as { userId: string }).userId);
    if (!person || person.deleted) throw new Error("Student not found");
    payerId = person.id;
  }

  switch (input.kind) {
    case "seat_purchase":
      if (!isOrg) throw new Error("Seats are bought by an organisation.");
      quantity = input.quantity ?? 0;
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10_000) throw new Error("Enter how many seats were paid for.");
      accessMonths = course.access_months;
      break;
    case "individual_enrolment":
      if (isOrg) throw new Error("An enrolment is for a student. Use seats for an organisation.");
      await assertCanEnrol(payerId, null, course.id);
      accessMonths = course.access_months;
      break;
    case "individual_extension": {
      if (isOrg) throw new Error("Choose the student whose access to extend.");
      const months = input.quantity ?? 0;
      if (!Number.isInteger(months) || months < 1 || months > 36) throw new Error("Enter the months paid for.");
      const enrolment = await enrolmentFor(payerId, course.id);
      if (!enrolment || enrolment.source !== "individual") throw new Error("This student has no course of their own on this course to extend.");
      if (!canExtend(snapshot(enrolment, false))) throw new Error("This enrolment cannot be extended.");
      quantity = months;
      metadata.enrolmentIds = [enrolment.id];
      metadata.months = months;
      break;
    }
    case "hold_extension": {
      if (!isOrg) throw new Error("Seat holds belong to an organisation.");
      const months = input.quantity ?? (await settings()).hold_extension_months;
      if (!Number.isInteger(months) || months < 1 || months > 24) throw new Error("Enter the months to extend the hold by.");
      const pools = await extendablePools(organisationId as string, course.id, "any");
      Object.assign(metadata, {
        poolIds: pools.map((pool) => pool.id),
        months,
        unused: pools.reduce((sum, pool) => sum + pool.unused, 0),
        waiting: pools.reduce((sum, pool) => sum + pool.waiting, 0),
      });
      break;
    }
    case "manual_payment": {
      const description = input.description?.trim() ?? "";
      if (description.length < 3 || description.length > 200) throw new Error("Describe what the payment was for, as it should read on the invoice.");
      metadata.description = description;
      break;
    }
  }

  // A one-line checkout, already paid. Nothing to invoice for a zero amount.
  const checkout = await startCheckout(
    payerId,
    [
      {
        organisation_id: organisationId,
        bill_to_organisation_id: organisationId,
        course_id: course.id,
        type: input.kind,
        quantity,
        unit_amount_cents: Math.round(input.amountCents / quantity),
        amount_cents: input.amountCents,
        refund_percent: course.refund_percent,
        access_months: accessMonths,
        metadata,
        payment_method: input.method,
        paid_at: paidAt.toISOString(),
        payment_reference: input.reference?.trim() || null,
        note: input.note?.trim() || null,
        recorded_by: actor.id,
      },
    ],
    { paid: true, failureMessage: "Could not record the payment" },
  );
  const order = checkout.orders[0];
  await logIfFailed(
    admin().from("audit_log").insert({ actor_id: actor.id, action: "manual_payment_recorded", detail: { orderId: order.id, kind: input.kind, amountCents: input.amountCents, method: input.method } }),
    "Audit log",
  );
  return order.id as string;
}

/** What's already been paid back on an order: processed refund requests on its enrolments plus refunds recorded by an admin. */
async function refundedOnOrder(orderId: string): Promise<number> {
  const [{ data: enrolments }, { data: manual }] = await Promise.all([
    admin().from("enrolments").select("id").eq("order_id", orderId),
    admin().from("order_refunds").select("amount_cents").eq("order_id", orderId),
  ]);
  const ids = (enrolments ?? []).map((row) => row.id as string);
  const { data: requests } = ids.length
    ? await admin().from("refund_requests").select("amount_cents").in("enrolment_id", ids).in("status", ["processed", "processing"])
    : { data: [] as { amount_cents: number }[] };
  const sum = (rows: { amount_cents: unknown }[] | null) => (rows ?? []).reduce((total, row) => total + (row.amount_cents as number), 0);
  return sum(requests) + sum(manual);
}

export type ManualRefundInput = {
  orderId: string;
  amountCents: number;
  method: "bank_transfer" | "payfast" | "other";
  refundedAt: string;
  reference?: string;
  note?: string;
  /** End the access bought: a student's own enrolment or extension, or a download (its copy is deleted). */
  endAccess: boolean;
};

/**
 * Records a refund paid outside the site's own refund flow (from the bank, or in the Payfast
 * dashboard). It shows in every billing view, and Xero gets a credit note with a refund payment
 * out of the matching account.
 */
export async function recordManualRefund(actor: AppUser, input: ManualRefundInput): Promise<void> {
  assertRole(actor, "admin");
  const order = await reloadOrder(input.orderId);
  if (order.status !== "paid") throw new Error("Only a paid order can be refunded.");
  if (!Number.isInteger(input.amountCents) || input.amountCents < 1) throw new Error("Enter the amount refunded.");
  const left = order.amount_cents - (await refundedOnOrder(order.id));
  if (input.amountCents > left) throw new Error(`Only R${(left / 100).toFixed(2)} of this payment hasn't been refunded yet.`);
  const refundedAt = new Date(input.refundedAt);
  if (Number.isNaN(refundedAt.getTime()) || refundedAt.getTime() > Date.now() + 86_400_000) throw new Error("Enter the date the refund was paid.");
  const individual = !order.organisation_id && (order.type === "individual_enrolment" || order.type === "individual_extension");
  const download = order.type === "download_purchase";
  const invoice = await invoiceForOrder(order);
  if (input.endAccess && !individual && !download) {
    throw new Error("Ending access applies to a student's own course or a download. For organisation seats, cancel or remove seats separately.");
  }
  const { data: row, error } = await admin()
    .from("order_refunds")
    .insert({
      order_id: order.id,
      amount_cents: input.amountCents,
      method: input.method,
      refunded_at: refundedAt.toISOString(),
      reference: input.reference?.trim() || null,
      note: input.note?.trim() || null,
      ended_access: input.endAccess,
      recorded_by: actor.id,
      // No invoice in Xero means nothing to credit.
      credit_status: invoice && (invoice.xero_invoice_id || invoice.invoice_status !== "complete") ? "pending" : "complete",
    })
    .select("id")
    .single();
  if (error || !row) throw internal(error, "Could not record the refund");
  if (input.endAccess && download) {
    const { data: entitlement } = await admin().from("entitlements").select("id").eq("order_id", order.id).maybeSingle();
    if (entitlement) await revokeEntitlements([entitlement.id], "refunded");
    else if (order.product_id) {
      // Not set up yet: a revoked entitlement stops the worker making a copy later.
      await must(
        admin().from("entitlements").insert({ user_id: order.payer_user_id, product_id: order.product_id, order_id: order.id, revoked_at: new Date().toISOString(), revoke_reason: "refunded" }),
        "Could not end access to the download.",
      );
    }
  } else if (input.endAccess) {
    const enrolmentId = order.metadata.enrolmentIds?.[0];
    const { data: enrolment } = enrolmentId
      ? await admin().from("enrolments").select("*").eq("id", enrolmentId).maybeSingle()
      : await admin().from("enrolments").select("*").eq("order_id", order.id).maybeSingle();
    if (enrolment) await revokeEnrolment(enrolment as Enrolment, "refunded");
  }
  await logIfFailed(
    admin().from("audit_log").insert({ actor_id: actor.id, action: "manual_refund_recorded", detail: { orderId: order.id, refundId: row.id, amountCents: input.amountCents, method: input.method, endAccess: input.endAccess } }),
    "Audit log",
  );
  const payer = await loadUser(order.payer_user_id);
  if (payer && !order.organisation_id) {
    await sendMail({ to: payer.email, ...refundProcessedEmail({ amountCents: input.amountCents, forSomeoneElse: false, ended: input.endAccess ? (download ? "download" : "course") : "nothing" }) }).catch((mailError) =>
      console.error("Manual refund email failed", forLog(mailError)),
    );
  }
}

/** Credit notes (with refund payments) in Xero for refunds an admin recorded. Retried every run until done. */
export async function recordOrderRefundCredits(): Promise<void> {
  const { data } = await admin().from("order_refunds").select("*").in("credit_status", ["pending", "failed"]).limit(50);
  for (const refund of data ?? []) {
    try {
      const order = await reloadOrder(refund.order_id as string);
      // Wait for the order's own invoice first.
      const invoice = await invoiceForOrder(order);
      if (!invoice?.xero_invoice_id) continue;
      const payer = await loadUser(order.payer_user_id);
      if (!payer) throw new Error("Payer not found");
      let contactName = payer.name;
      let contactEmail = payer.email;
      let taxNumber: string | undefined;
      // The credit note goes to whoever the invoice was addressed to.
      if (order.bill_to_organisation_id) {
        const { data: org } = await admin().from("organisations").select("*").eq("id", order.bill_to_organisation_id).single();
        if (org?.billing_email_ciphertext) {
          contactEmail = decryptString(org.billing_email_ciphertext as string);
          contactName = org.name as string;
        }
        taxNumber = orgVatNumber(org);
      }
      const title = await orderTitle(order);
      const contactId = await upsertXeroContact(contactName, contactEmail, taxNumber);
      const creditId = await createCreditNote({
        contactId,
        invoiceId: invoice.xero_invoice_id,
        description: `Refund — ${title}`,
        amount: (refund.amount_cents as number) / 100,
        reference: `refund-${refund.id}`,
        refund: { via: refund.method === "payfast" ? "payfast" : "bank", date: refund.refunded_at as string, reference: (refund.reference as string | null) ?? undefined },
      });
      // Xero finds the credit note by its reference if this has to be retried.
      await must(admin().from("order_refunds").update({ xero_credit_note_id: creditId, credit_status: "complete", credit_error: null }).eq("id", refund.id));
    } catch (error) {
      await logIfFailed(admin().from("order_refunds").update({ credit_status: "failed", credit_error: messageOf(error) }).eq("id", refund.id), "Recording a credit note failure");
    }
  }
}

/** Choices for the admin's Record a payment form. */
export async function manualPaymentOptions() {
  const [{ data: orgs }, { data: courses }, { data: students }] = await Promise.all([
    admin().from("organisations").select("id, name").order("name"),
    admin().from("courses").select("id, title, individual_price_cents, seat_price_cents, extension_price_cents").order("title"),
    admin().from("user_roles").select("user_id").eq("role", "student"),
  ]);
  const people = await loadUsers((students ?? []).map((row) => row.user_id as string));
  return {
    organisations: (orgs ?? []).map((org) => ({ id: org.id as string, name: org.name as string })),
    students: people
      .filter((person) => !person.deleted)
      .map((person) => ({ id: person.id, name: person.name, email: person.email }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    courses: (courses ?? []).map((course) => ({
      id: course.id as string,
      title: course.title as string,
      individualPriceCents: course.individual_price_cents as number,
      seatPriceCents: course.seat_price_cents as number,
      extensionPriceCents: course.extension_price_cents as number,
    })),
  };
}
