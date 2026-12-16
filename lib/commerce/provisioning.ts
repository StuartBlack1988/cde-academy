/** Setting up what a paid order bought: seat pools, enrolments, extensions and TalentLMS access. */
import { addMonths, canExtend, nextEndDate } from "../access";
import { loadUser } from "../accounts";
import { admin, logIfFailed, must } from "../db";
import { noticeEmail } from "../emails";
import { forLog, internal } from "../errors";
import { sendMail } from "../mailer";
import { zar } from "../payfast";
import { enrolTalent, ensureTalentUser, setTalentUserActive } from "../talent";
import { paths, PRIVATE_BUCKET, watermarkText } from "../download-rules";
import { formatDate } from "../format";
import { readFile, removeFiles, writeFile } from "../storage";
import { watermarkPdf } from "../watermark";
import { orderNumber } from "./checkout";
import { applyHoldExtension } from "./holds";
import { courseById, courseIdOf, type Enrolment, enrolmentFor, type Order, orderTitle, reloadOrder, settings, snapshot } from "./shared";

export async function provisionOrder(order: Order): Promise<void> {
  const fresh = await reloadOrder(order.id);
  if (fresh.provision_status === "complete") return;
  if (fresh.type === "seat_purchase") {
    const { data: existing } = await admin().from("seat_pools").select("id").eq("order_id", fresh.id).maybeSingle();
    if (!existing) {
      if (!fresh.organisation_id || !fresh.access_months) throw new Error("This seat order has no organisation or access length");
      const config = await settings();
      const { error } = await admin().from("seat_pools").insert({
        organisation_id: fresh.organisation_id,
        course_id: courseIdOf(fresh),
        order_id: fresh.id,
        seats_purchased: fresh.quantity,
        seats_left: fresh.quantity,
        access_months: fresh.access_months,
        hold_until: addMonths(new Date(), config.seat_hold_months).toISOString(),
      });
      // 23505: a parallel run already created this order's pool (seat_pools_order_once).
      if (error && error.code !== "23505") throw internal(error, "Could not create the seats");
    }
    return;
  }
  if (fresh.type === "individual_enrolment") {
    const payer = await loadUser(fresh.payer_user_id);
    if (!payer) throw new Error("Payer not found");
    let enrolment = await enrolmentFor(payer.id, courseIdOf(fresh));
    // Enrolled before this payment (two checkouts opened at once, or a seat taken meanwhile):
    // the money bought nothing, so it goes to an admin instead of being silently absorbed.
    if (enrolment && enrolment.order_id !== fresh.id) throw new DuplicatePurchase(enrolment.id, payer.name);
    if (!enrolment) {
      const now = new Date();
      const { data, error } = await admin()
        .from("enrolments")
        .insert({
          user_id: payer.id,
          course_id: courseIdOf(fresh),
          order_id: fresh.id,
          source: "individual",
          access_starts_at: now.toISOString(),
          access_ends_at: addMonths(now, fresh.access_months ?? 1).toISOString(),
        })
        .select("*")
        .single();
      if (error || !data) throw internal(error, "Could not enrol");
      enrolment = data as Enrolment;
    }
    await ensureLms(enrolment, payer.email, payer.name);
    return;
  }
  if (fresh.type === "hold_extension") {
    await applyHoldExtension(fresh);
    return;
  }
  if (fresh.type === "download_purchase") {
    await provisionDownload(fresh);
    return;
  }
  // A payment recorded by an admin for something custom: nothing to set up.
  if (fresh.type === "manual_payment") return;
  const ids = fresh.metadata.enrolmentIds ?? [];
  const months = fresh.metadata.months ?? 1;
  for (const id of ids) {
    await applyExtension(id, months, "payfast", fresh.id, fresh.payer_user_id);
  }
}

/**
 * A payment that bought nothing: an individual enrolment for someone already on the course
 * (enrolmentId is theirs), or a download for someone who already has a copy (enrolmentId null).
 */
export class DuplicatePurchase extends Error {
  constructor(
    readonly enrolmentId: string | null,
    payerName: string,
  ) {
    super(
      enrolmentId
        ? `${payerName} was already enrolled on this course when this payment arrived, so it gave them nothing. Refund it (Record refund) or arrange it with them.`
        : `${payerName} already had this download when this payment arrived, so it gave them nothing. Refund it (Record refund) or arrange it with them.`,
    );
    this.name = "DuplicatePurchase";
  }
}

/**
 * A bought download: the buyer's entitlement (one per order), then their own copy, watermarked
 * with their name, email and order number, in the private bucket. Each part is skipped once
 * done, so a retry after a Storage failure carries on where it stopped.
 */
async function provisionDownload(order: Order): Promise<void> {
  if (!order.product_id) throw new Error("This download order has no product");
  const payer = await loadUser(order.payer_user_id);
  if (!payer) throw new Error("Payer not found");
  const byOrder = () => admin().from("entitlements").select("*").eq("order_id", order.id).maybeSingle();
  let { data: entitlement } = await byOrder();
  if (!entitlement) {
    const { error } = await admin().from("entitlements").insert({ user_id: payer.id, product_id: order.product_id, order_id: order.id });
    if (error && error.code !== "23505") throw internal(error, "Could not record the download");
    ({ data: entitlement } = await byOrder());
    // Not this order's (a parallel run would have made it): the person already has a live copy
    // from another payment (entitlements_live_once).
    if (!entitlement) throw new DuplicatePurchase(null, payer.name);
  }
  // Done, or refunded before it was set up: nothing to make.
  if (entitlement.licensed_at || entitlement.revoked_at) return;
  await makeLicensedCopy(entitlement, order, payer);
}

/**
 * Stamps the buyer's own copy from the download's current PDF and records where it is. Run when
 * the order is set up, and again by the Library if the copy has gone missing; it overwrites.
 */
export async function makeLicensedCopy(
  entitlement: { id: string; product_id: string },
  order: { checkout_id: string },
  payer: { id: string; name: string; email: string },
): Promise<string> {
  const { data: product, error } = await admin().from("products").select("file_path").eq("id", entitlement.product_id).single();
  if (error || !product) throw internal(error, "Download not found");
  if (!product.file_path) throw new Error("This download has no file to send. Upload its PDF.");
  const number = orderNumber(order.checkout_id);
  const name = payer.name.trim() || payer.email;
  const stamped = await watermarkPdf(
    await readFile(PRIVATE_BUCKET, product.file_path),
    watermarkText({ name, email: payer.email, orderNumber: number, date: formatDate(new Date()) }),
    [`Order ${number}`, `Licensed to ${name}`],
  );
  const path = paths.licensed(payer.id, entitlement.id);
  await writeFile(PRIVATE_BUCKET, path, stamped, "application/pdf");
  const { data: kept, error: keepError } = await admin()
    .from("entitlements")
    .update({ licensed_path: path, licensed_at: new Date().toISOString() })
    .eq("id", entitlement.id)
    .is("revoked_at", null)
    .select("id");
  if (keepError) throw internal(keepError, "Could not record the download copy");
  if (!kept?.length) {
    // Refunded or deleted while it was being stamped: the copy mustn't stay.
    await removeFiles(PRIVATE_BUCKET, [path]);
    throw new Error("This download was refunded, so it's no longer in your Library.");
  }
  return path;
}

/** Tells the admins once, when the worker first finds a duplicate purchase. */
export async function notifyDuplicatePurchase(order: Order, message: string): Promise<void> {
  try {
    const title = await orderTitle(order);
    const { systemNotificationRecipients } = await import("../profile");
    const base = process.env.APP_URL?.trim().replace(/\/$/, "");
    const detail = `Order ${order.id} for ${title} (R${zar(order.amount_cents)}): ${message}`;
    for (const to of await systemNotificationRecipients()) {
      await sendMail({
        to,
        ...noticeEmail({
          subject: "Payment for something the person already has",
          heading: "Duplicate payment",
          message: base ? `${detail} See ${base}/admin?tab=billing.` : detail,
          origin: base,
        }),
      });
    }
  } catch (error) {
    console.error(`Duplicate purchase email for order ${order.id} failed`, forLog(error));
  }
}

export async function ensureLms(enrolment: Enrolment, email: string, name: string): Promise<void> {
  const course = await courseById(enrolment.course_id);
  const talentId = await ensureTalentUser({ email, name, existingId: enrolment.talentlms_user_id });
  await enrolTalent(talentId, course.talentlms_course_id);
  await setTalentUserActive(talentId, true);
  await must(
    admin().from("enrolments").update({ talentlms_user_id: talentId, lms_access: "open", revoke_reason: null, lms_status: "enrolled" }).eq("id", enrolment.id),
  );
}

async function applyExtension(
  enrolmentId: string,
  months: number,
  source: "payfast" | "admin",
  orderId: string | null,
  actorId: string,
): Promise<void> {
  const { data } = await admin().from("enrolments").select("*").eq("id", enrolmentId).single();
  if (!data) throw new Error("Enrolment not found");
  const enrolment = data as Enrolment;
  if (!canExtend(snapshot(enrolment, false))) throw new Error("This enrolment cannot be extended");
  const now = new Date();
  // Paid or free: running access moves on from its end date, lapsed access restarts from today.
  const end = nextEndDate(new Date(enrolment.access_ends_at), months, now);
  // One transaction: moves the end date and records the extension. A retried order
  // that already extended this enrolment returns false and changes nothing.
  const { data: applied, error } = await admin().rpc("apply_extension", {
    p_enrolment: enrolment.id,
    p_months: months,
    p_source: source,
    // Null for an admin's free months; the function takes null although the generated type says string.
    p_order: orderId as string,
    p_actor: actorId,
    p_expected_end: enrolment.access_ends_at,
    p_new_end: end.toISOString(),
  });
  if (error) throw internal(error);
  if (applied && source === "admin") {
    await logIfFailed(
      admin().from("audit_log").insert({
        actor_id: actorId,
        action: "free_months",
        detail: { enrolmentId, months },
      }),
      "Audit log",
    );
  }
  // Runs on a retry too, in case TalentLMS failed after the extension was saved.
  const person = await loadUser(enrolment.user_id);
  if (person) await ensureLms(enrolment, person.email, person.name);
}

/** Admin → Seats (or a user's Edit view): adds the course's additional months, free, from the date access ends. */
export async function grantFreeMonths(actorId: string, enrolmentId: string): Promise<void> {
  const { data } = await admin().from("enrolments").select("course_id").eq("id", enrolmentId).maybeSingle();
  if (!data) throw new Error("Enrolment not found");
  const course = await courseById(data.course_id as string);
  await applyExtension(enrolmentId, course.additional_months, "admin", null, actorId);
}
