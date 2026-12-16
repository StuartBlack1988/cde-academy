/** Starting a Payfast checkout and accepting Payfast's payment notification (ITN). */
import { type AppUser } from "../accounts";
import { admin } from "../db";
import { internal } from "../errors";
import { type PayfastFields, payfastProcessUrl, payfastSignature, validateItnWithPayfast, zar } from "../payfast";
import { priceLine } from "./pricing";
import { settings, startCheckout } from "./shared";

const LINE_TYPE = {
  individual: "enrolment",
  seats: "seats",
  individual_extension: "individual_extension",
  org_extension: "org_extension",
} as const;

/** Pays for one thing straight away (the buttons on course and portal pages), through priceLine. */
export async function createCheckout(
  user: AppUser,
  input: {
    courseSlug: string;
    kind: keyof typeof LINE_TYPE;
    quantity: number;
    enrolmentIds?: string[];
    months?: number;
  },
  origin: string,
) {
  if (!user.emailConfirmed) throw new Error("Confirm your email before paying. Use the link we sent you.");
  const { data: course, error } = await admin().from("courses").select("id").eq("slug", input.courseSlug).maybeSingle();
  if (error) throw internal(error);
  if (!course) throw new Error("Course not found");
  const priced = await priceLine(user, {
    lineType: LINE_TYPE[input.kind],
    courseId: course.id,
    quantity: input.quantity,
    months: input.months,
    enrolmentIds: input.enrolmentIds,
  });
  const checkout = await startCheckout(user.id, [priced.line]);
  const fields = checkoutFields(checkout, [priced.description], user, origin, {
    returnPath: "/student?paid=1",
    cancelPath: `/courses/${priced.course.slug}?cancelled=1`,
  });
  const hold = await settings();
  return { url: payfastProcessUrl(), fields, orderId: checkout.orders[0].id, holdMonths: hold.seat_hold_months };
}

/**
 * The signed Payfast form for paying a checkout. One line is named by its description; several by
 * an order number, with the lines listed in the description (Payfast allows 100 and 255 characters).
 */
export function checkoutFields(
  checkout: { checkoutId: string; amountCents: number },
  descriptions: string[],
  user: AppUser,
  origin: string,
  paths: { returnPath: string; cancelPath: string },
): PayfastFields {
  const several = descriptions.length > 1;
  const fields: PayfastFields = {
    merchant_id: process.env.PAYFAST_MERCHANT_ID ?? "",
    merchant_key: process.env.PAYFAST_MERCHANT_KEY ?? "",
    return_url: `${origin}${paths.returnPath}`,
    cancel_url: `${origin}${paths.cancelPath}`,
    notify_url: `${origin}/api/payfast/itn`,
    name_first: user.name.split(" ")[0] ?? user.name,
    name_last: user.name.split(" ").slice(1).join(" ") || user.name,
    email_address: user.email,
    m_payment_id: checkout.checkoutId,
    amount: zar(checkout.amountCents),
    item_name: (several ? `CDE Academy order ${orderNumber(checkout.checkoutId)}` : descriptions[0]).slice(0, 100),
    item_description: (several ? descriptions.join("; ") : descriptions[0]).slice(0, 255),
    custom_str1: checkout.checkoutId,
  };
  fields.signature = payfastSignature(fields, process.env.PAYFAST_PASSPHRASE ?? "");
  return fields;
}

/** A short reference for a checkout, for people (Payfast's item name, receipts). */
export function orderNumber(checkoutId: string): string {
  return checkoutId.replaceAll("-", "").slice(0, 8).toUpperCase();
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
