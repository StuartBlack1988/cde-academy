/** Types and small helpers the commerce modules share. */
import { type AccessSnapshot } from "../access";
import { type AppUser, loadUser, type Role } from "../accounts";
import { emailHash } from "../crypto";
import { admin, type DbEnum } from "../db";
import type { Json } from "../database.types";
import { internal } from "../errors";

export type Course = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  landing: Landing;
  individual_price_cents: number;
  seat_price_cents: number;
  extension_price_cents: number;
  access_months: number;
  /** Default extra months: an admin's free extension and the preselected paid extension length. */
  additional_months: number;
  refund_percent: number;
  talentlms_course_id: string;
  cpd_points: number;
  published: boolean;
};

export type Landing = {
  overview?: string;
  accreditation?: string;
  modules?: { title: string; presenter: string }[];
  testimonials?: { quote: string; name: string; role: string }[];
};

export type Order = {
  id: string;
  payer_user_id: string;
  organisation_id: string | null;
  /** Null only for a download purchase, which has no course. */
  course_id: string | null;
  type: string;
  quantity: number;
  unit_amount_cents: number;
  amount_cents: number;
  refund_percent: number;
  access_months: number | null;
  status: string;
  /** The checkout (payment) this order was bought in; its invoice is in checkout_invoices. */
  checkout_id: string;
  /** Who the order is invoiced to: an organisation, or null for the payer. */
  bill_to_organisation_id: string | null;
  /** What was bought, in the catalogue (a course's product for course orders). */
  product_id: string | null;
  pf_payment_id: string | null;
  provision_status: string;
  /** Failed tries since the last success or admin retry, and when the next may run (lib/retry.ts). */
  provision_failures: number;
  provision_retry_at: string | null;
  metadata: {
    enrolmentIds?: string[];
    months?: number;
    /** hold_extension: the seat purchases extended, and the seats they held when requested. */
    poolIds?: string[];
    unused?: number;
    waiting?: number;
    /**
     * individual_extension / org_extension: the learners whose access had already ended, and the
     * lapsed extension admin fee charged once for each of them (not refundable).
     */
    lapsedEnrolmentIds?: string[];
    lapsedFeeCents?: number;
    /** hold_extension: true when it reinstates holds that had already lapsed (the admins are emailed). */
    reinstatement?: boolean;
    /** manual_payment: what the payment was for, as it appears on the invoice. */
    description?: string;
  };
  /** Why provisioning last failed; cleared when it succeeds. */
  provision_error: string | null;
  /**
   * individual_enrolment paid while the payer was already enrolled on the course (e.g. two
   * checkouts open at once). Nothing is provisioned; an admin refunds or arranges it.
   */
  duplicate_of_enrolment: string | null;
  /** payfast, or how an admin-recorded payment arrived (eft, cash, other). */
  payment_method?: string;
  paid_at?: string | null;
  payment_reference?: string | null;
  note?: string | null;
};

/** One Xero invoice in a checkout: for an organisation, or for the payer when bill_to_organisation_id is null. */
export type CheckoutInvoice = {
  id: string;
  checkout_id: string;
  bill_to_organisation_id: string | null;
  amount_cents: number;
  xero_invoice_id: string | null;
  invoice_status: string;
  invoice_error: string | null;
  /** Failed tries since the last success or admin retry, and when the next may run (lib/retry.ts). */
  invoice_failures: number;
  invoice_retry_at: string | null;
};

export type Enrolment = {
  id: string;
  user_id: string;
  course_id: string;
  organisation_id: string | null;
  order_id: string | null;
  source: string;
  access_starts_at: string;
  access_ends_at: string;
  completed_at: string | null;
  talentlms_user_id: string | null;
  progress_percent: number;
  progress_synced_at: string | null;
  lms_status: "enrolled" | "missing" | "removed" | null;
  lms_enrolled_at: string | null;
  lms_time_spent_seconds: number | null;
  lms_access: "open" | "revoked";
  revoke_reason: "time_ended" | "completed" | "refunded" | "account_deleted" | null;
  /** The first time the student opened the course in TalentLMS; refunds count use from here. */
  first_opened_at: string | null;
};

export function publicCourse(course: Course) {
  return {
    slug: course.slug,
    title: course.title,
    summary: course.summary,
    landing: course.landing,
    individualPriceCents: course.individual_price_cents,
    seatPriceCents: course.seat_price_cents,
    extensionPriceCents: course.extension_price_cents,
    accessMonths: course.access_months,
    cpdPoints: course.cpd_points,
  };
}

export async function settings() {
  const { data, error } = await admin().from("platform_settings").select("*").eq("id", 1).single();
  if (error || !data) throw new Error("Platform settings are missing");
  return data as {
    seat_hold_months: number;
    xero_clearing_account_code: string;
    refund_admin_fee_cents: number;
    hold_extension_fee_cents: number;
    hold_reinstatement_fee_cents: number;
    hold_extension_months: number;
    lapsed_extension_fee_cents: number;
  };
}

export async function courseById(id: string): Promise<Course> {
  const { data, error } = await admin().from("courses").select("*").eq("id", id).single();
  if (error || !data) throw new Error("Course not found");
  return data as Course;
}

/** An order's course, for steps that only course orders reach (a download purchase has none). */
export function courseIdOf(order: Pick<Order, "id" | "course_id">): string {
  if (!order.course_id) throw new Error(`Order ${order.id} has no course.`);
  return order.course_id;
}

/** What an order is for, by name: its course's title, or the download's. */
export async function orderTitle(order: Pick<Order, "course_id" | "product_id">): Promise<string> {
  if (order.course_id) return (await courseById(order.course_id)).title;
  if (order.product_id) {
    const { data } = await admin().from("products").select("title").eq("id", order.product_id).maybeSingle();
    if (data?.title) return data.title;
  }
  return "Order";
}

/** What each order is for, by name (see orderTitle), loaded together: order id → title. */
export async function orderTitles(orders: Pick<Order, "id" | "course_id" | "product_id">[]): Promise<Map<string, string>> {
  const courses = await coursesById(orders.map((order) => order.course_id));
  const productIds = [...new Set(orders.filter((order) => !order.course_id && order.product_id).map((order) => order.product_id as string))];
  const products = new Map<string, string>();
  if (productIds.length) {
    const { data, error } = await admin().from("products").select("id, title").in("id", productIds);
    if (error) throw internal(error);
    for (const row of data ?? []) if (row.title) products.set(row.id, row.title);
  }
  return new Map(
    orders.map((order) => [order.id, order.course_id ? (courses.get(order.course_id)?.title ?? "Course") : (products.get(order.product_id ?? "") ?? "Order")]),
  );
}

/** Loads the given courses in one query; null ids (download purchases) are skipped. `known` rows are reused instead of fetched again. */
export async function coursesById(ids: (string | null)[], known: Course[] = []): Promise<Map<string, Course>> {
  const map = new Map(known.map((course) => [course.id, course]));
  const missing = [...new Set(ids)].filter((id): id is string => id !== null && !map.has(id));
  if (missing.length) {
    const { data, error } = await admin().from("courses").select("*").in("id", missing);
    if (error) throw internal(error);
    for (const course of (data ?? []) as Course[]) map.set(course.id, course);
  }
  for (const id of ids) if (id !== null && !map.has(id)) throw new Error("Course not found");
  return map;
}

/** The organisation's VAT number for Xero, only while it is marked VAT registered. */
export function orgVatNumber(org: Record<string, unknown> | null): string | undefined {
  return org?.vat_registered && org.vat_number ? (org.vat_number as string) : undefined;
}

export async function reloadOrder(id: string): Promise<Order> {
  const { data, error } = await admin().from("orders").select("*").eq("id", id).single();
  if (error || !data) throw new Error("Order not found");
  return data as Order;
}

/** One order to create in a checkout: what was bought and who it's invoiced to. */
export type CheckoutLine = {
  organisation_id: string | null;
  bill_to_organisation_id: string | null;
  /** Null for a download purchase. */
  course_id: string | null;
  /** Defaults to the course's product; a download purchase names its product. */
  product_id?: string;
  type: DbEnum<"order_type">;
  quantity: number;
  unit_amount_cents: number;
  amount_cents: number;
  refund_percent: number;
  access_months: number | null;
  metadata: Order["metadata"];
  /** Admin-recorded payments only. */
  payment_method?: string;
  paid_at?: string | null;
  payment_reference?: string | null;
  recorded_by?: string | null;
  note?: string | null;
};

/**
 * Creates a checkout with its orders and one invoice per party, in one transaction. `paid`
 * records a payment already received (an admin-recorded or free one). Returns the orders in
 * the order of `lines`.
 */
export async function startCheckout(
  payerId: string,
  lines: CheckoutLine[],
  options: { paid?: boolean; cartItemIds?: string[]; failureMessage?: string } = {},
): Promise<{ checkoutId: string; amountCents: number; orders: Order[] }> {
  const { data: rows, error } = await admin().rpc("create_checkout", {
    p_payer: payerId,
    p_lines: lines as unknown as Json,
    p_paid: options.paid ?? false,
    p_cart_items: options.cartItemIds ?? [],
  });
  const failed = options.failureMessage ?? "Could not start checkout";
  if (error || !rows?.length) throw internal(error, failed);
  const ids = rows.map((row) => row.order_id);
  const { data: orders, error: readError } = await admin().from("orders").select("*").in("id", ids);
  if (readError || !orders || orders.length !== ids.length) throw internal(readError, failed);
  // In the order of the lines.
  const byId = new Map((orders as Order[]).map((order) => [order.id, order]));
  const sorted = ids.map((id) => byId.get(id)!);
  return { checkoutId: rows[0].checkout_id, amountCents: sorted.reduce((sum, order) => sum + order.amount_cents, 0), orders: sorted };
}

/** The invoice an order is on: its checkout's invoice for the party the order is billed to. */
export async function invoiceForOrder(order: Pick<Order, "checkout_id" | "bill_to_organisation_id">): Promise<CheckoutInvoice | null> {
  let query = admin().from("checkout_invoices").select("*").eq("checkout_id", order.checkout_id);
  query = order.bill_to_organisation_id ? query.eq("bill_to_organisation_id", order.bill_to_organisation_id) : query.is("bill_to_organisation_id", null);
  const { data, error } = await query.maybeSingle();
  if (error) throw internal(error);
  return (data as CheckoutInvoice | null) ?? null;
}

/** The invoices for many orders at once, keyed by order id. */
export async function invoicesForOrders(orders: Pick<Order, "id" | "checkout_id" | "bill_to_organisation_id">[]): Promise<Map<string, CheckoutInvoice>> {
  const result = new Map<string, CheckoutInvoice>();
  const checkoutIds = [...new Set(orders.map((order) => order.checkout_id))];
  if (checkoutIds.length === 0) return result;
  const rows: CheckoutInvoice[] = [];
  for (let i = 0; i < checkoutIds.length; i += 200) {
    const { data, error } = await admin().from("checkout_invoices").select("*").in("checkout_id", checkoutIds.slice(i, i + 200));
    if (error) throw internal(error);
    rows.push(...((data ?? []) as CheckoutInvoice[]));
  }
  const byParty = new Map(rows.map((row) => [`${row.checkout_id}:${row.bill_to_organisation_id ?? ""}`, row]));
  for (const order of orders) {
    const invoice = byParty.get(`${order.checkout_id}:${order.bill_to_organisation_id ?? ""}`);
    if (invoice) result.set(order.id, invoice);
  }
  return result;
}

/**
 * The person's enrolment on the course, leaving out refunded ones: a refunded course can be bought
 * again, as a new enrolment (at most one that isn't refunded, enrolments_one_live_per_course).
 */
export async function enrolmentFor(userId: string, courseId: string): Promise<Enrolment | null> {
  const { data } = await admin()
    .from("enrolments")
    .select("*")
    .eq("user_id", userId)
    .eq("course_id", courseId)
    .or("revoke_reason.is.null,revoke_reason.neq.refunded")
    .maybeSingle();
  return (data as Enrolment | null) ?? null;
}

export function snapshot(enrolment: Enrolment, extensionWindowOpen: boolean): AccessSnapshot {
  return {
    lmsAccess: enrolment.lms_access,
    revokeReason: enrolment.revoke_reason,
    completedAt: enrolment.completed_at ? new Date(enrolment.completed_at) : null,
    accessEndsAt: new Date(enrolment.access_ends_at),
    extensionWindowOpen,
  };
}

export async function extensionOpen(enrolment: Enrolment): Promise<boolean> {
  if (!enrolment.completed_at) return false;
  if (new Date(enrolment.access_ends_at).getTime() <= Date.now()) return false;
  const { data } = await admin()
    .from("enrolment_extensions")
    .select("created_at")
    .eq("enrolment_id", enrolment.id)
    .gt("created_at", enrolment.completed_at)
    .limit(1);
  return Boolean(data && data.length > 0);
}

export async function loadByEmail(email: string): Promise<AppUser | null> {
  const { data } = await admin().from("profiles").select("id").eq("email_hash", emailHash(email)).maybeSingle();
  return data ? loadUser(data.id as string) : null;
}

export async function organisationName(id: string): Promise<string | undefined> {
  const { data } = await admin().from("organisations").select("name").eq("id", id).maybeSingle();
  return (data?.name as string | undefined) ?? undefined;
}

export const ORDER_KINDS: Record<string, string> = {
  individual_enrolment: "Individual enrolment",
  seat_purchase: "Organisational seat purchase",
  individual_extension: "Individual extension",
  org_extension: "Organisational extension",
  hold_extension: "Seat hold extension",
  manual_payment: "Payment",
  download_purchase: "Download",
};

export const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

export async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await work(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export function withTimeout(promise: Promise<void>, ms: number): Promise<void> {
  return Promise.race([promise, new Promise<void>((resolve) => setTimeout(resolve, ms))]);
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown error";
}

export function assertRole(user: AppUser, role: Role): void {
  if (!user.roles.includes(role)) throw new Error("You do not have access to this portal");
}

export function humaniseType(value: string): string {
  const text = value.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
