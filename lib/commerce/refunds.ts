/** Refund requests: the quote, the request, and an admin processing it through Payfast and Xero. */
import { type AppUser, loadUser, loadUsers } from "../accounts";
import { decryptString } from "../crypto";
import { admin, logIfFailed, must } from "../db";
import { refundDeclinedEmail, refundProcessedEmail, refundRequestAdminEmail, refundRequestedEmail } from "../emails";
import { forLog, internal } from "../errors";
import { sendMail } from "../mailer";
import { PayfastRefundRejected, type PayfastRefundQuery, queryPayfastRefund, type RefundBankAccount, refundPayfastPayment, refundPlan, zar } from "../payfast";
import { allocateRefund, monthsUsed, readSentRefunds, refundBlockedByProgress, type RefundPart, refundQuote, type RefundQuote, remainingRefunds } from "../refund-math";
import { createCreditNote, upsertXeroContact } from "../xero";
import { refundAdminFeeCents, refundMaxProgressPercent, refundsEnabled } from "./catalog";
import { revokeEnrolment } from "./learners";
import { courseById, coursesById, type Enrolment, invoiceForOrder, messageOf, type Order, orgVatNumber, reloadOrder } from "./shared";

/**
 * Only a student who bought the course for themselves can ask for a refund, from their own
 * portal. Organisation seats are not refundable here.
 */
function selfPaid(user: AppUser, enrolment: Enrolment): boolean {
  return enrolment.source === "individual" && enrolment.user_id === user.id && Boolean(enrolment.order_id);
}

/** Too far through the course to ask for a refund: completed, or past the admin's progress limit. */
function pastRefundPoint(enrolment: Enrolment, maxPercent: number): boolean {
  return refundBlockedByProgress({ progressPercent: enrolment.progress_percent, completed: Boolean(enrolment.completed_at), maxPercent });
}

function pastRefundPointMessage(maxPercent: number): string {
  return maxPercent >= 100
    ? "A course you have completed can't be refunded."
    : `A refund can't be requested once you've completed more than ${maxPercent}% of a course.`;
}

/**
 * Whether to offer the student a refund on this enrolment. `refundLimitPercent` is set when the
 * only reason not to is their progress, so the page can say why.
 */
export async function refundOffer(user: AppUser, enrolment: Enrolment) {
  const empty = { canRefund: false, refundStatus: null as string | null, refundLimitPercent: null as number | null };
  if (!selfPaid(user, enrolment) || enrolment.revoke_reason === "refunded") return empty;
  const { data: existing } = await admin().from("refund_requests").select("status").eq("enrolment_id", enrolment.id).maybeSingle();
  if (existing) return { ...empty, refundStatus: existing.status as string };
  // Switched off in the admin profile: nobody is offered a refund. Requests already made still show and can be processed.
  const [enabled, maxPercent] = await Promise.all([refundsEnabled(), refundMaxProgressPercent()]);
  if (!enabled) return empty;
  if (pastRefundPoint(enrolment, maxPercent)) return { ...empty, refundLimitPercent: maxPercent };
  return { ...empty, canRefund: true };
}

async function refundPartsFor(payerId: string, enrolment: Enrolment): Promise<RefundPart[]> {
  if (!enrolment.order_id) return [];
  const [order, { data: extensions }] = await Promise.all([
    reloadOrder(enrolment.order_id),
    admin().from("enrolment_extensions").select("order_id").eq("enrolment_id", enrolment.id).eq("source", "payfast"),
  ]);
  if (order.payer_user_id !== payerId || order.status !== "paid" || !order.pf_payment_id) return [];
  const parts: RefundPart[] = [{ pfPaymentId: order.pf_payment_id, shareCents: order.unit_amount_cents }];
  const extensionIds = (extensions ?? []).map((row) => row.order_id as string | null).filter((id): id is string => Boolean(id));
  const { data: extraRows } = extensionIds.length
    ? await admin().from("orders").select("*").in("id", extensionIds)
    : { data: [] };
  const extras = new Map(((extraRows ?? []) as Order[]).map((row) => [row.id, row]));
  for (const id of extensionIds) {
    const extra = extras.get(id);
    if (!extra) throw new Error("Order not found");
    if (extra.payer_user_id !== payerId || !extra.pf_payment_id) continue;
    const people = extra.metadata.enrolmentIds?.length || 1;
    // This learner's months only: a lapsed extension admin fee in the same payment is not refundable.
    const lapsedFees = (extra.metadata.lapsedEnrolmentIds?.length ?? 0) * (extra.metadata.lapsedFeeCents ?? 0);
    parts.push({ pfPaymentId: extra.pf_payment_id, shareCents: Math.round((extra.amount_cents - lapsedFees) / people) });
  }
  return parts;
}

/** When use started: the first time the course was opened, or the start of access if it shows progress from before this was recorded. */
function usageStart(enrolment: Enrolment): Date | null {
  if (enrolment.first_opened_at) return new Date(enrolment.first_opened_at);
  if (enrolment.progress_percent > 0 || enrolment.completed_at) return new Date(enrolment.access_starts_at);
  return null;
}

export type RefundOffer = RefundQuote & { enrolmentId: string; courseTitle: string; usageStartedAt: string | null };

/** What a student can be refunded right now, worked out the same way the request will be. */
export async function refundQuoteFor(user: AppUser, enrolmentId: string): Promise<RefundOffer> {
  const { data } = await admin().from("enrolments").select("*").eq("id", enrolmentId).maybeSingle();
  if (!data) throw new Error("Enrolment not found");
  const enrolment = data as Enrolment;
  if (!(await refundsEnabled())) throw new Error("Refunds can't be requested at the moment.");
  if (!selfPaid(user, enrolment)) throw new Error("Only courses you bought yourself can be refunded here.");
  if (enrolment.revoke_reason === "refunded") throw new Error("This course was already refunded.");
  // Judged when the student asks (this runs for the quote and the request), not when an admin processes it.
  const maxPercent = await refundMaxProgressPercent();
  if (pastRefundPoint(enrolment, maxPercent)) throw new Error(pastRefundPointMessage(maxPercent));
  const [course, parts, adminFee] = await Promise.all([courseById(enrolment.course_id), refundPartsFor(user.id, enrolment), refundAdminFeeCents()]);
  if (parts.length === 0) throw new Error("We could not find your payment for this course.");
  const start = usageStart(enrolment);
  const quote = refundQuote({
    paidCents: parts.reduce((sum, part) => sum + part.shareCents, 0),
    adminFeeCents: adminFee,
    monthPriceCents: course.extension_price_cents,
    monthsUsed: monthsUsed(start, new Date()),
  });
  return { ...quote, enrolmentId: enrolment.id, courseTitle: course.title, usageStartedAt: start?.toISOString() ?? null };
}

export async function requestRefund(user: AppUser, enrolmentId: string, origin: string): Promise<RefundOffer> {
  const quote = await refundQuoteFor(user, enrolmentId);
  if (quote.refundableCents <= 0) throw new Error("There is nothing left to refund on this course.");
  const { error } = await admin().from("refund_requests").insert({
    payer_user_id: user.id,
    enrolment_id: enrolmentId,
    amount_cents: quote.refundableCents,
    quote,
  });
  if (error) throw new Error("You have already asked for a refund on this course.");
  // The request is saved; failed emails must not tell the person it failed.
  await sendMail({ to: user.email, ...refundRequestedEmail({ amountCents: quote.refundableCents }) }).catch((mailError) =>
    console.error("Refund request email failed", forLog(mailError)),
  );
  const { systemNotificationRecipients } = await import("../profile");
  const url = `${(process.env.APP_URL || origin).replace(/\/$/, "")}/admin?tab=billing#refunds`;
  for (const to of await systemNotificationRecipients().catch(() => [] as string[])) {
    await sendMail({ to, ...refundRequestAdminEmail({ learner: user.name, email: user.email, quote, url }) }).catch((mailError) =>
      console.error("Refund request admin email failed", forLog(mailError)),
    );
  }
  return quote;
}

const REFUND_STALE_MS = 10 * 60 * 1000;

/**
 * A Payfast refund that was sent but whose result isn't saved (refund_requests.payfast_check).
 * Set before each Payfast call and cleared once the result is saved; while it is set the request
 * is not processed again until an admin has checked Payfast, so nobody is refunded twice.
 */
export type PayfastCheck = {
  pfPaymentId: string;
  amountCents: number;
  startedAt: string;
  /** Payfast's refund id, when Payfast confirmed the refund but saving it failed. */
  refundId?: string;
  /** What went wrong, for the admin. */
  problem?: string;
};

/** What an admin found in Payfast for a refund whose result wasn't known. */
export type PayfastOutcome = "sent" | "not_sent";

/**
 * What processing a refund came back with when it couldn't finish yet: Payfast pays this payment
 * out to a bank account (it wasn't paid by card), so the admin needs the buyer's bank details.
 */
export type RefundDecision = {
  bankAccountNeeded?: { banks: { value: string; label: string }[]; amountCents: number; pfPaymentId: string };
};

export async function decideRefund(
  adminUser: AppUser,
  requestId: string,
  action: "process" | "decline",
  payfastOutcome?: PayfastOutcome,
  /** The buyer's bank account, for a payment Payfast refunds by bank payout. Passed to Payfast, never stored. */
  bankAccount?: RefundBankAccount,
): Promise<RefundDecision> {
  if (!adminUser.roles.includes("admin")) throw new Error("Admin only");
  const { data } = await admin().from("refund_requests").select("*").eq("id", requestId).single();
  if (!data) throw new Error("Refund request not found");
  if (data.status === "processed") return {};
  const payer = await loadUser(data.payer_user_id as string);
  if (!payer) throw new Error("Payer not found");
  if (data.status === "declined") throw new Error("This refund was already declined");
  const check = (data.payfast_check ?? null) as PayfastCheck | null;
  if (action === "decline") {
    const declined = await admin()
      .from("refund_requests")
      .update({ status: "declined", resolved_at: new Date().toISOString() })
      .eq("id", requestId)
      .eq("status", "requested")
      .select("id");
    if (!declined.data?.length) throw new Error("This refund is being processed and can no longer be declined");
    await sendMail({ to: payer.email, ...refundDeclinedEmail() }).catch((error) =>
      console.error("Refund declined email failed", forLog(error)),
    );
    return {};
  }
  if (check && !payfastOutcome) {
    throw new Error(
      `Check Payfast first: the refund of R${zar(check.amountCents)} on payment ${check.pfPaymentId} may already have gone through. Then say whether it did.`,
    );
  }
  const { data: enrolmentRow } = await admin().from("enrolments").select("*").eq("id", data.enrolment_id).single();
  const enrolment = enrolmentRow as Enrolment;
  const parts = await refundPartsFor(payer.id, enrolment);

  const now = new Date().toISOString();
  let claimed;
  if (check) {
    // The admin has looked in Payfast. Clearing the check claims the request, so a second
    // admin answering at the same time finds it gone. "sent" records that refund as done.
    const before = readSentRefunds(data.payfast_refund_ids).sent;
    const confirmed =
      payfastOutcome === "sent"
        ? [...before, { pfPaymentId: check.pfPaymentId, amountCents: check.amountCents, refundId: check.refundId ?? "confirmed in Payfast by an admin" }]
        : before;
    claimed = await admin()
      .from("refund_requests")
      .update({ status: "processing", processing_started_at: now, payfast_check: null, payfast_refund_ids: confirmed })
      .eq("id", requestId)
      .eq("status", "processing")
      .not("payfast_check", "is", null)
      .select("*");
    if (!claimed.error && claimed.data?.length) {
      await logIfFailed(
        admin().from("audit_log").insert({ actor_id: adminUser.id, action: "refund_payfast_checked", detail: { requestId, outcome: payfastOutcome, check } }),
        "Audit log",
      );
    }
  } else {
    // Only one request may process a refund at a time. A request left in "processing" by a
    // crash can be picked up again after REFUND_STALE_MS, but never while a Payfast refund's
    // result is unknown (payfast_check).
    const staleBefore = new Date(Date.now() - REFUND_STALE_MS).toISOString();
    claimed = await admin()
      .from("refund_requests")
      .update({ status: "processing", processing_started_at: now })
      .eq("id", requestId)
      .is("payfast_check", null)
      .or(
        `status.eq.requested,and(status.eq.processing,or(processing_started_at.is.null,processing_started_at.lt."${staleBefore}"))`,
      )
      .select("*");
  }
  if (claimed.error) throw internal(claimed.error);
  const row = claimed.data?.[0];
  if (!row) throw new Error("This refund is already being processed. Refresh in a few minutes.");

  // Nothing was sent for the current payment, so the request can simply be tried again.
  const release = () =>
    logIfFailed(
      admin().from("refund_requests").update({ status: "requested", processing_started_at: null, payfast_check: null }).eq("id", requestId),
      `Resetting refund request ${requestId}`,
    );

  // Each Payfast refund is saved the moment it succeeds, so a retry after a
  // failure part-way through only sends the refunds that are still missing.
  const { sent, legacyComplete } = readSentRefunds(row.payfast_refund_ids);
  const toSend = legacyComplete ? [] : remainingRefunds(allocateRefund(parts, data.amount_cents as number), sent);
  for (const part of toSend) {
    // Payfast says first whether this payment can be refunded, and whether to its card or to a bank account.
    let before: PayfastRefundQuery;
    try {
      before = await queryPayfastRefund(part.pfPaymentId);
    } catch (error) {
      await release();
      throw new Error(`${messageOf(error)}. Nothing was refunded; try again.`);
    }
    const plan = refundPlan(before, part.amountCents);
    if ("refused" in plan) {
      await release();
      throw new Error(`Payfast won't refund R${zar(part.amountCents)} on payment ${part.pfPaymentId}: ${plan.refused}`);
    }
    if (plan.method === "BANK_PAYOUT" && !bankAccount) {
      // Not paid by card: Payfast pays it into the buyer's bank account, so the admin needs it from them.
      await release();
      return { bankAccountNeeded: { banks: before.banks, amountCents: part.amountCents, pfPaymentId: part.pfPaymentId } };
    }
    // Written before the call: if this request dies mid-call, the check stops anyone sending it again unseen.
    const intent: PayfastCheck = { ...part, startedAt: new Date().toISOString() };
    await must(admin().from("refund_requests").update({ payfast_check: intent }).eq("id", requestId), "Could not start the Payfast refund");
    try {
      await refundPayfastPayment(part.pfPaymentId, part.amountCents, plan.method === "BANK_PAYOUT" ? bankAccount : undefined);
    } catch (error) {
      if (error instanceof PayfastRefundRejected) {
        await release();
        throw new Error(`Payfast turned down the refund of R${zar(part.amountCents)} on payment ${part.pfPaymentId}, so nothing was refunded. ${error.message}`);
      }
      await logIfFailed(
        admin().from("refund_requests").update({ payfast_check: { ...intent, problem: messageOf(error) } }).eq("id", requestId),
        `Recording the Payfast problem on refund request ${requestId}`,
      );
      throw new Error(
        `Payfast didn't confirm the refund of R${zar(part.amountCents)} on payment ${part.pfPaymentId} (${messageOf(error)}). It may have been paid. Check Payfast, then say on this request whether it went through.`,
      );
    }
    // Payfast said yes. Its refund query must now show that much less left to refund, or an admin checks.
    const after = await queryPayfastRefund(part.pfPaymentId).catch((error: unknown) => messageOf(error));
    const refundedCents = typeof after === "string" ? null : before.availableCents - after.availableCents;
    if (refundedCents === null || refundedCents < part.amountCents) {
      const problem =
        typeof after === "string"
          ? `Payfast accepted the refund, but checking it failed: ${after}`
          : `Payfast accepted the refund, but still shows R${zar(after.availableCents)} left to refund (R${zar(before.availableCents)} before)`;
      await logIfFailed(admin().from("refund_requests").update({ payfast_check: { ...intent, problem } }).eq("id", requestId), `Recording the Payfast check on refund request ${requestId}`);
      throw new Error(`${problem}. Check payment ${part.pfPaymentId} in Payfast, then say on this request whether it was refunded.`);
    }
    const refundId = `confirmed by Payfast ${new Date().toISOString()}`;
    sent.push({ ...part, refundId });
    const saved = await admin().from("refund_requests").update({ payfast_refund_ids: sent, payfast_check: null }).eq("id", requestId);
    if (saved.error) {
      // The check is still set, so this payment isn't refunded again. Note the refund id on it if possible.
      await logIfFailed(
        admin().from("refund_requests").update({ payfast_check: { ...intent, refundId, problem: `Refunded in Payfast but not saved: ${saved.error.message}` } }).eq("id", requestId),
        `Recording the Payfast refund on refund request ${requestId}`,
      );
      throw new Error(
        `The Payfast refund of R${zar(part.amountCents)} on payment ${part.pfPaymentId} went through but was not saved: ${saved.error.message}. Confirm it as refunded on refund request ${requestId}.`,
      );
    }
  }
  await revokeEnrolment(enrolment, "refunded");
  await must(admin().from("refund_requests").update({ status: "processed", resolved_at: new Date().toISOString() }).eq("id", requestId));
  // The refund has gone through. A failed email must not stop the credit note or show the admin an error.
  await sendMail({
    to: payer.email,
    ...refundProcessedEmail({ amountCents: data.amount_cents as number, forSomeoneElse: enrolment.user_id !== payer.id }),
  }).catch((error) => console.error("Refund processed email failed", forLog(error)));
  await attachCredit(requestId, payer, enrolment, data.amount_cents as number);
  return {};
}

export async function attachCredit(requestId: string, payer: AppUser, enrolment: Enrolment, amountCents: number): Promise<void> {
  try {
    if (!enrolment.order_id) return;
    const order = await reloadOrder(enrolment.order_id);
    const invoice = await invoiceForOrder(order);
    if (!invoice?.xero_invoice_id) return;
    const course = await courseById(enrolment.course_id);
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
    const contactId = await upsertXeroContact(contactName, contactEmail, taxNumber);
    const creditId = await createCreditNote({
      contactId,
      invoiceId: invoice.xero_invoice_id,
      description: `Partial refund — ${course.title}`,
      amount: amountCents / 100,
      reference: `refund-${requestId}`,
    });
    await must(admin().from("refund_requests").update({ xero_credit_note_id: creditId, credit_status: "complete" }).eq("id", requestId));
  } catch {
    await logIfFailed(admin().from("refund_requests").update({ credit_status: "failed" }).eq("id", requestId), "Recording a credit note failure");
  }
}

export type AdminRefund = {
  id: string;
  status: string;
  amountCents: number;
  createdAt: string;
  resolvedAt: string | null;
  learner: string;
  email: string;
  courseTitle: string;
  /** The calculation the student saw; empty for requests made before refunds were worked out by use. */
  quote: Partial<RefundQuote>;
  /** A Payfast refund whose result isn't known: an admin must check Payfast before processing goes on. */
  payfastCheck: PayfastCheck | null;
};

/** Refund requests on the admin Billing tab: newest first, with who asked, for which course, and how the amount was worked out. */
export async function adminRefunds(): Promise<AdminRefund[]> {
  const { data: rows } = await admin().from("refund_requests").select("*").order("created_at", { ascending: false }).limit(100);
  const requests = rows ?? [];
  if (requests.length === 0) return [];
  const { data: enrolments } = await admin()
    .from("enrolments")
    .select("id, user_id, course_id")
    .in("id", requests.map((row) => row.enrolment_id as string));
  const enrolmentOf = new Map((enrolments ?? []).map((row) => [row.id as string, row]));
  const [people, courses] = await Promise.all([
    loadUsers(requests.map((row) => row.payer_user_id as string)),
    coursesById((enrolments ?? []).map((row) => row.course_id as string)),
  ]);
  const personOf = new Map(people.map((person) => [person.id, person]));
  return requests.map((row) => {
    const person = personOf.get(row.payer_user_id as string);
    const enrolment = enrolmentOf.get(row.enrolment_id as string);
    return {
      id: row.id as string,
      status: row.status as string,
      amountCents: row.amount_cents as number,
      createdAt: row.created_at as string,
      resolvedAt: (row.resolved_at as string | null) ?? null,
      learner: person?.name ?? "Unknown person",
      email: person?.email ?? "",
      courseTitle: enrolment ? (courses.get(enrolment.course_id as string)?.title ?? "Unknown course") : "Unknown course",
      quote: (row.quote ?? {}) as Partial<RefundQuote>,
      payfastCheck: (row.payfast_check ?? null) as PayfastCheck | null,
    };
  });
}
