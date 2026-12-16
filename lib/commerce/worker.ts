/** The background worker: one run at a time, provisioning and invoicing paid orders with retries, and the periodic jobs. */
import { decideAccess } from "../access";
import { type AppUser, loadUser, loadUsers } from "../accounts";
import { admin, type DbFunction, logIfFailed, must, type TableUpdate } from "../db";
import { noticeEmail } from "../emails";
import { forLog, internal } from "../errors";
import { sendMail } from "../mailer";
import { zar } from "../payfast";
import { gaveUp, MAX_ATTEMPTS, nextRetryAt, retryDue } from "../retry";
import { after } from "next/server";
import { invoiceCheckoutInvoice, ordersOnInvoice, sendCheckoutReceipt } from "./invoicing";
import { revokeEnrolment } from "./learners";
import { DuplicatePurchase, ensureLms, notifyDuplicatePurchase, provisionOrder } from "./provisioning";
import { recordOrderRefundCredits } from "./reconcile";
import { attachCredit } from "./refunds";
import { releaseSeats } from "./seats";
import { assertRole, type CheckoutInvoice, eachLimited, type Enrolment, extensionOpen, invoiceForOrder, messageOf, type Order, orderTitle, reloadOrder, snapshot } from "./shared";

// No longer than a function may run (maxDuration 300 on every route that runs the worker), so a
// run that was cut off frees the lock in time for the next scheduled run.
const QUEUE_LEASE_SECONDS = 5 * 60;
const QUEUE_MAX_PASSES = 5;

async function queueRpc<T>(name: DbFunction, params: Record<string, unknown>): Promise<T> {
  const { data, error } = await admin().rpc(name, params as never);
  if (error) throw internal({ message: `${name} failed: ${error.message}` });
  return data as T;
}

const renewQueueLease = (newPass = false) =>
  queueRpc<void>("queue_renew", { p_seconds: QUEUE_LEASE_SECONDS, p_new_pass: newPass });

/**
 * Runs the background work with at most one run at a time. A Payfast notification
 * or the cron that arrives during a run asks that run for another pass, so new
 * paid orders are not left waiting for the next cron.
 */
export async function processQueues(): Promise<void> {
  const tryLock = () => queueRpc<boolean>("queue_try_lock", { p_seconds: QUEUE_LEASE_SECONDS });
  if (!(await tryLock())) {
    await queueRpc<void>("queue_request_rerun", {});
    // The holder may have released between the two calls. If so, take over.
    if (!(await tryLock())) return;
  }
  let released = false;
  try {
    for (let pass = 0; pass < QUEUE_MAX_PASSES; pass++) {
      if (pass > 0) await renewQueueLease(true);
      await runQueuePass();
      if (await queueRpc<boolean>("queue_unlock", { p_force: false })) {
        released = true;
        return;
      }
    }
  } finally {
    if (!released) await queueRpc<boolean>("queue_unlock", { p_force: true });
  }
}

/**
 * Runs `work` while holding the background-worker lock, so it never races order
 * provisioning or revocations. Waits up to `waitMs` for a running pass to finish.
 * A payment that arrived meanwhile asked for a rerun; that pass runs afterwards.
 */
export async function withQueueLock<T>(work: (renew: () => Promise<void>) => Promise<T>, waitMs = 90_000): Promise<T> {
  const deadline = Date.now() + waitMs;
  while (!(await queueRpc<boolean>("queue_try_lock", { p_seconds: QUEUE_LEASE_SECONDS }))) {
    if (Date.now() > deadline) {
      throw new Error("The background worker was busy with orders for over a minute, so the sync could not start.");
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  try {
    return await work(() => renewQueueLease());
  } finally {
    const released = await queueRpc<boolean>("queue_unlock", { p_force: false }).catch(() => false);
    if (!released) {
      await queueRpc<boolean>("queue_unlock", { p_force: true }).catch(() => false);
      after(() => processQueues().catch((error) => console.error("Queue rerun after sync failed", forLog(error))));
    }
  }
}

async function runQueuePass(): Promise<void> {
  const { data: orders } = await admin().from("orders").select("*").eq("status", "paid").neq("provision_status", "complete");
  const now = new Date();
  for (const order of (orders ?? []) as Order[]) await processOrder(order, now);
  await renewQueueLease();
  const { data: invoices } = await admin()
    .from("checkout_invoices")
    .select("*, checkouts!inner(status)")
    .eq("checkouts.status", "paid")
    .neq("invoice_status", "complete");
  // Each invoice of a paid checkout that isn't in Xero yet (the joined checkout is only the filter).
  for (const invoice of (invoices ?? []) as unknown as CheckoutInvoice[]) await processInvoice(invoice, now);
  await renewQueueLease();
  await sendDueReceipts();
  await renewQueueLease();
  await retryPendingLms();
  await renewQueueLease();
  await lapseInvites();
  await renewQueueLease();
  await revokeDue();
  await renewQueueLease();
  await retryCredits();
  await renewQueueLease();
  await recordOrderRefundCredits();
  await renewQueueLease();
  // Deleted accounts whose TalentLMS user still holds their name and email.
  const { eraseDeletedLmsUsers } = await import("../profile");
  await eraseDeletedLmsUsers().catch((error) => console.error("TalentLMS erasure pass failed", forLog(error)));
  await renewQueueLease();
  // Learners who finished a course get their CPD details by email.
  const { sendPendingCompletionEmails } = await import("../cpd");
  await sendPendingCompletionEmails().catch((error) => console.error("Completion emails failed", forLog(error)));
}

/**
 * Sets up what one paid order bought, if that step is due (lib/retry.ts), and records a failure
 * on the order's own columns alone. Returns whether anything was due. Invoicing is separate
 * (processInvoice), so a TalentLMS failure never holds up the invoice.
 */
export async function processOrder(order: Order, now: Date): Promise<boolean> {
  // A duplicate purchase waits for an admin; retrying it would change nothing.
  const due =
    order.status === "paid" &&
    !order.duplicate_of_enrolment &&
    retryDue({ status: order.provision_status, failures: order.provision_failures, retryAt: order.provision_retry_at }, now);
  if (!due) return false;
  await renewQueueLease();
  try {
    await provisionOrder(order);
    await must(
      admin().from("orders").update({ provision_status: "complete", provision_error: null, provision_failures: 0, provision_retry_at: null }).eq("id", order.id),
    );
  } catch (error) {
    const duplicate = error instanceof DuplicatePurchase;
    // A duplicate isn't retried at all. A course's is held by duplicate_of_enrolment and doesn't
    // count towards giving up; a download's has no enrolment to point to, so it's given up on at
    // once and waits for an admin's Retry.
    const failures = !duplicate ? order.provision_failures + 1 : error.enrolmentId ? order.provision_failures : Math.max(order.provision_failures, MAX_ATTEMPTS);
    // Only this step's own columns are written, so nothing else on the order is undone.
    await logIfFailed(
      admin()
        .from("orders")
        .update({
          provision_status: "failed",
          provision_error: messageOf(error),
          ...(duplicate && error.enrolmentId ? { duplicate_of_enrolment: error.enrolmentId } : {}),
          provision_failures: failures,
          provision_retry_at: nextRetryAt(failures, new Date())?.toISOString() ?? null,
        })
        .eq("id", order.id),
      `Recording provisioning failure on order ${order.id}`,
    );
    if (duplicate) await notifyDuplicatePurchase(order, error.message);
    else if (gaveUp(failures)) await notifyGaveUp(order, "Setting up access", messageOf(error), failures);
  }
  return true;
}

/**
 * Makes the Xero invoice for one party of a paid checkout, if that step is due, and records a
 * failure on the invoice's own columns alone. Returns whether anything was due.
 */
export async function processInvoice(invoice: CheckoutInvoice, now: Date): Promise<boolean> {
  if (!retryDue({ status: invoice.invoice_status, failures: invoice.invoice_failures, retryAt: invoice.invoice_retry_at }, now)) return false;
  await renewQueueLease();
  try {
    await invoiceCheckoutInvoice(invoice);
  } catch (error) {
    const failures = invoice.invoice_failures + 1;
    await logIfFailed(
      admin()
        .from("checkout_invoices")
        .update({
          invoice_status: "failed",
          invoice_error: messageOf(error),
          invoice_failures: failures,
          invoice_retry_at: nextRetryAt(failures, new Date())?.toISOString() ?? null,
        })
        .eq("id", invoice.id),
      `Recording invoicing failure on invoice ${invoice.id}`,
    );
    if (gaveUp(failures)) {
      const [order] = await ordersOnInvoice(invoice).catch(() => [] as Order[]);
      if (order) await notifyGaveUp(order, "Invoicing in Xero", messageOf(error), failures);
    }
  }
  return true;
}

/** Receipts for paid checkouts whose invoices are all settled; sendCheckoutReceipt checks and claims each. */
/** How long a receipt that can't go yet waits before it's looked at again: about one worker run. */
const RECEIPT_RECHECK_MINUTES = 10;

async function sendDueReceipts(): Promise<void> {
  const now = new Date();
  const { data } = await admin()
    .from("checkouts")
    .select("id")
    .eq("status", "paid")
    .is("receipt_sent_at", null)
    .gt("amount_cents", 0)
    .or(`receipt_check_at.is.null,receipt_check_at.lte.${now.toISOString()}`)
    .order("receipt_check_at", { ascending: true, nullsFirst: true })
    .order("created_at")
    .limit(50);
  for (const row of data ?? []) {
    let done = false;
    try {
      done = await sendCheckoutReceipt(row.id);
    } catch (error) {
      // Unclaimed, so a later run tries again.
      console.error(`Receipt for checkout ${row.id} failed`, forLog(error));
    }
    // Not yet (invoices still retrying, or the email failed): looked at again later, after the
    // ones waiting behind it, so a few stuck receipts can't hold up the rest.
    if (!done) {
      const later = new Date(now.getTime() + RECEIPT_RECHECK_MINUTES * 60_000).toISOString();
      await logIfFailed(admin().from("checkouts").update({ receipt_check_at: later }).eq("id", row.id), "Deferring a receipt");
    }
  }
}

/** Open enrolments that never got TalentLMS access, e.g. a seat accepted while TalentLMS was down. */
async function retryPendingLms(): Promise<void> {
  const { data } = await admin().from("enrolments").select("*").eq("lms_access", "open").is("talentlms_user_id", null);
  const rows = (data ?? []) as Enrolment[];
  // One query for everyone's profile instead of one per enrolment.
  const people = new Map((await loadUsers(rows.map((row) => row.user_id))).map((person) => [person.id, person]));
  await eachLimited(rows, 4, async (row) => {
    const person = people.get(row.user_id);
    if (!person) return;
    try {
      await ensureLms(row, person.email, person.name);
    } catch {
      // Still shows as "being prepared". The next run tries again.
    }
  });
}

/** Tells the admins once, when the worker stops retrying an order step. */
async function notifyGaveUp(order: Order, step: string, problem: string, failures: number): Promise<void> {
  try {
    const title = await orderTitle(order);
    const { systemNotificationRecipients } = await import("../profile");
    const base = process.env.APP_URL?.trim().replace(/\/$/, "");
    const detail = `${step} for order ${order.id} (${title}, R${zar(order.amount_cents)}) failed ${failures} times, so it is no longer retried automatically. Last error: ${problem}. Fix the cause, then use Retry on the order.`;
    for (const to of await systemNotificationRecipients()) {
      await sendMail({
        to,
        ...noticeEmail({
          subject: "An order needs attention",
          heading: "Order stopped retrying",
          message: base ? `${detail} See ${base}/admin?tab=billing.` : detail,
          origin: base,
        }),
      });
    }
  } catch (error) {
    console.error(`Gave-up email for order ${order.id} failed`, forLog(error));
  }
}

/**
 * Billing → Retry: starts an order's failed steps again now, with a fresh count of tries.
 * A duplicate purchase's access is left alone; only its invoice is retried.
 */
export async function retryOrder(actor: AppUser, orderId: string): Promise<void> {
  assertRole(actor, "admin");
  const order = await reloadOrder(orderId);
  if (order.status !== "paid") throw new Error("Only a paid order can be retried.");
  const update: TableUpdate<"orders"> = {};
  if (order.provision_status !== "complete" && !order.duplicate_of_enrolment) {
    Object.assign(update, { provision_failures: 0, provision_retry_at: null });
  }
  // The order's invoice may cover other orders of the same checkout; retrying it is still one invoice.
  const invoice = await invoiceForOrder(order);
  const retryInvoice = Boolean(invoice && invoice.invoice_status !== "complete");
  if (Object.keys(update).length === 0 && !retryInvoice) throw new Error("There is nothing left to retry on this order.");
  if (Object.keys(update).length) await must(admin().from("orders").update(update).eq("id", order.id), "Could not retry the order");
  if (retryInvoice && invoice) {
    await must(admin().from("checkout_invoices").update({ invoice_failures: 0, invoice_retry_at: null }).eq("id", invoice.id), "Could not retry the order");
  }
  await logIfFailed(
    admin().from("audit_log").insert({ actor_id: actor.id, action: "order_retried", detail: { orderId: order.id, ...update, ...(retryInvoice ? { invoiceId: invoice?.id } : {}) } }),
    "Audit log",
  );
}

async function lapseInvites(): Promise<void> {
  const { data: pools } = await admin().from("seat_pools").select("id").lt("hold_until", new Date().toISOString());
  for (const pool of pools ?? []) {
    // Count the invites this update actually lapsed, not ones read beforehand.
    const { data: lapsed } = await admin()
      .from("seat_assignments")
      .update({ status: "lapsed", token_hash: null })
      .eq("seat_pool_id", pool.id)
      .eq("status", "invited")
      .select("id");
    await releaseSeats(pool.id as string, lapsed?.length ?? 0);
  }
}

async function revokeDue(): Promise<void> {
  const { data } = await admin().from("enrolments").select("*").eq("lms_access", "open");
  for (const row of (data ?? []) as Enrolment[]) {
    const decision = decideAccess(snapshot(row, await extensionOpen(row)), new Date());
    if (decision === "revoke_time" || decision === "revoke_completed") {
      try {
        await revokeEnrolment(row, decision === "revoke_time" ? "time_ended" : "completed");
      } catch {
        // Leave the row open so the next cron, or the open-course click, tries again.
      }
    }
  }
}

async function retryCredits(): Promise<void> {
  const { data } = await admin().from("refund_requests").select("*").eq("status", "processed").eq("credit_status", "failed");
  for (const row of data ?? []) {
    const payer = await loadUser(row.payer_user_id as string);
    const { data: enrolment } = await admin().from("enrolments").select("*").eq("id", row.enrolment_id).maybeSingle();
    if (payer && enrolment) await attachCredit(row.id as string, payer, enrolment as Enrolment, row.amount_cents as number);
  }
}
