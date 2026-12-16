/** Starting a Payfast checkout and accepting Payfast's payment notification (ITN). */
import { accessLapsed, canExtend, enrolledMessage, enrolmentBlock } from "../access";
import { type AppUser, assertOrgPermission } from "../accounts";
import { emailHash } from "../crypto";
import { admin, type DbEnum } from "../db";
import { internal } from "../errors";
import { type PayfastFields, payfastProcessUrl, payfastSignature, validateItnWithPayfast, zar } from "../payfast";
import { ownIndividualEnrolment } from "./learners";
import { type Course, type Enrolment, enrolmentFor, type Order, settings, snapshot, startCheckout } from "./shared";

/** Keeps one checkout to a size a person would really buy; larger orders are arranged by EFT. */
export const MAX_SEATS_PER_ORDER = 1000;

export async function createCheckout(
  user: AppUser,
  input: {
    courseSlug: string;
    kind: "individual" | "seats" | "individual_extension" | "org_extension";
    quantity: number;
    enrolmentIds?: string[];
    months?: number;
  },
  origin: string,
) {
  if (!user.emailConfirmed) throw new Error("Confirm your email before paying. Use the link we sent you.");
  const { data: courseRow } = await admin().from("courses").select("*").eq("slug", input.courseSlug).maybeSingle();
  // An unpublished course is closed to new buyers, but people already on it can still extend.
  const isExtension = input.kind === "individual_extension" || input.kind === "org_extension";
  if (!courseRow || (!courseRow.published && !isExtension)) throw new Error("Course not found");
  const course = courseRow as Course;
  const months = input.months && input.months > 0 ? input.months : 1;
  const hold = await settings();
  const now = new Date();
  // Learners whose access has already ended: each one adds the lapsed extension admin fee.
  let lapsed: string[] = [];
  let type: DbEnum<"order_type"> = "individual_enrolment";
  let quantity = 1;
  let unit = course.individual_price_cents;
  let organisationId: string | null = null;
  const metadata: Order["metadata"] = {};

  if (input.kind === "individual") {
    await assertCanEnrol(user.id, null, course.id);
  } else if (input.kind === "seats") {
    assertOrgPermission(user, "buy_seats");
    if (!user.organisationId) throw new Error("Only an organisation admin can buy seats");
    quantity = input.quantity;
    if (quantity < 1) throw new Error("Choose at least one seat");
    if (quantity > MAX_SEATS_PER_ORDER) throw new Error(`Buy at most ${MAX_SEATS_PER_ORDER} seats at a time, or contact us for more.`);
    unit = course.seat_price_cents;
    type = "seat_purchase";
    organisationId = user.organisationId;
  } else if (input.kind === "individual_extension") {
    const enrolment = await ownIndividualEnrolment(user.id, input.enrolmentIds?.[0]);
    if (enrolment.course_id !== course.id) throw new Error("That enrolment is for a different course");
    if (!canExtend(snapshot(enrolment, false))) throw new Error("This enrolment cannot be extended");
    if (accessLapsed(new Date(enrolment.access_ends_at), now)) lapsed = [enrolment.id];
    type = "individual_extension";
    quantity = months;
    unit = course.extension_price_cents;
    metadata.enrolmentIds = [enrolment.id];
    metadata.months = months;
  } else {
    assertOrgPermission(user, "buy_seats");
    if (!user.organisationId) throw new Error("Only an organisation admin can extend learners");
    const ids = input.enrolmentIds ?? [];
    if (ids.length === 0) throw new Error("Choose at least one learner");
    const { data: rows } = await admin().from("enrolments").select("*").in("id", ids).eq("organisation_id", user.organisationId);
    if (!rows || rows.length !== ids.length) throw new Error("One of those learners is not in your organisation");
    for (const row of rows as Enrolment[]) {
      if (row.course_id !== course.id) throw new Error("One of those learners is on a different course");
      if (!canExtend(snapshot(row, false))) throw new Error("A refunded learner cannot be extended");
    }
    lapsed = (rows as Enrolment[]).filter((row) => accessLapsed(new Date(row.access_ends_at), now)).map((row) => row.id);
    type = "org_extension";
    quantity = ids.length * months;
    unit = course.extension_price_cents;
    organisationId = user.organisationId;
    metadata.enrolmentIds = ids;
    metadata.months = months;
  }

  const lapsedFee = lapsed.length ? hold.lapsed_extension_fee_cents : 0;
  if (lapsedFee) Object.assign(metadata, { lapsedEnrolmentIds: lapsed, lapsedFeeCents: lapsedFee });
  const checkout = await startCheckout(user.id, [
    {
      organisation_id: organisationId,
      // An organisation's purchases are invoiced to it; anything else to the payer.
      bill_to_organisation_id: organisationId,
      course_id: course.id,
      type,
      quantity,
      unit_amount_cents: unit,
      amount_cents: unit * quantity + lapsed.length * lapsedFee,
      refund_percent: course.refund_percent,
      access_months: type === "seat_purchase" || type === "individual_enrolment" ? course.access_months : null,
      metadata,
    },
  ]);
  const fields = checkoutFields(checkout, checkout.orders[0], course, user, origin);
  return { url: payfastProcessUrl(), fields, orderId: checkout.orders[0].id, holdMonths: hold.seat_hold_months };
}

/** The signed Payfast form for paying a checkout. */
export function checkoutFields(
  checkout: { checkoutId: string; amountCents: number },
  order: Order,
  course: Course,
  user: AppUser,
  origin: string,
  returnPath = "/student?paid=1",
): PayfastFields {
  const fields: PayfastFields = {
    merchant_id: process.env.PAYFAST_MERCHANT_ID ?? "",
    merchant_key: process.env.PAYFAST_MERCHANT_KEY ?? "",
    return_url: `${origin}${returnPath}`,
    cancel_url: `${origin}/courses/${course.slug}?cancelled=1`,
    notify_url: `${origin}/api/payfast/itn`,
    name_first: user.name.split(" ")[0] ?? user.name,
    name_last: user.name.split(" ").slice(1).join(" ") || user.name,
    email_address: user.email,
    m_payment_id: checkout.checkoutId,
    amount: zar(checkout.amountCents),
    item_name: course.title.slice(0, 100),
    item_description: order.type.replaceAll("_", " ").slice(0, 255),
    custom_str1: checkout.checkoutId,
  };
  fields.signature = payfastSignature(fields, process.env.PAYFAST_PASSPHRASE ?? "");
  return fields;
}

export async function handleItn(rawBody: string): Promise<void> {
  const fields: PayfastFields = {};
  for (const [key, value] of new URLSearchParams(rawBody).entries()) fields[key] = value;
  const expected = payfastSignature(fields, process.env.PAYFAST_PASSPHRASE ?? "");
  if (!fields.signature || fields.signature !== expected) throw new Error("Invalid Payfast signature");
  // Defence in depth: the notification must be for this merchant account.
  const merchantId = process.env.PAYFAST_MERCHANT_ID;
  if (!merchantId || fields.merchant_id !== merchantId) throw new Error("Payfast merchant ID does not match");
  const valid = await validateItnWithPayfast(rawBody);
  if (!valid) throw new Error("Payfast did not validate the notification");
  if (fields.payment_status !== "COMPLETE") return;
  const { data: checkout } = await admin().from("checkouts").select("*").eq("id", fields.m_payment_id).maybeSingle();
  if (!checkout) throw new Error("Order not found");
  if (zar(checkout.amount_cents) !== Number(fields.amount_gross).toFixed(2)) {
    throw new Error("Amount does not match the order");
  }
  if (checkout.status === "paid") return;
  // The checkout and all its orders become paid together; a repeated notification changes nothing.
  const { error } = await admin().rpc("mark_checkout_paid", { p_checkout: checkout.id, p_pf_payment_id: fields.pf_payment_id ?? "" });
  if (error) {
    if (error.code === "23505") return;
    throw internal(error);
  }
}

export async function assertCanEnrol(userId: string | null, email: string | null, courseId: string): Promise<void> {
  if (userId) {
    const existing = await enrolmentFor(userId, courseId);
    if (existing) throw new Error(enrolledMessage(new Date(existing.access_ends_at).getTime() <= Date.now() || existing.lms_access === "revoked"));
  }
  if (email) {
    const { data: invite } = await admin()
      .from("seat_assignments")
      .select("id")
      .eq("email_hash", emailHash(email))
      .eq("course_id", courseId)
      .eq("status", "invited")
      .maybeSingle();
    if (enrolmentBlock({ alreadyEnrolled: false, openInvite: Boolean(invite) }) === "invited") {
      throw new Error("This person already has an invite for the course.");
    }
  }
}
