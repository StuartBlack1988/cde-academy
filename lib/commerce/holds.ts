/** Seat holds: how long unused seats are kept, and paid extensions of the hold. */
import { nextHoldUntil } from "../access";
import { type AppUser, assertOrgPermission } from "../accounts";
import { admin, must } from "../db";
import { internal } from "../errors";
import { type PayfastFields, payfastProcessUrl } from "../payfast";
import { checkoutFields } from "./checkout";
import { courseById, type Order, settings } from "./shared";

/**
 * The organisation's seat purchases for one course that still hold seats nobody has taken up:
 * never assigned (seats_left) or invited but not yet accepted. Accepted seats aren't held.
 */
export async function heldPools(organisationId: string, courseId: string) {
  const { data: pools } = await admin()
    .from("seat_pools")
    .select("id, hold_until, seats_left")
    .eq("organisation_id", organisationId)
    .eq("course_id", courseId);
  const ids = (pools ?? []).map((pool) => pool.id as string);
  const { data: invited } = ids.length
    ? await admin().from("seat_assignments").select("seat_pool_id").in("seat_pool_id", ids).eq("status", "invited")
    : { data: [] as { seat_pool_id: string }[] };
  const waitingIn = new Map<string, number>();
  for (const row of invited ?? []) waitingIn.set(row.seat_pool_id as string, (waitingIn.get(row.seat_pool_id as string) ?? 0) + 1);
  return (pools ?? [])
    .map((pool) => ({ id: pool.id as string, holdUntil: pool.hold_until as string, unused: pool.seats_left as number, waiting: waitingIn.get(pool.id as string) ?? 0 }))
    .filter((pool) => pool.unused + pool.waiting > 0);
}

/** Moves each pool's hold on by `months`, idempotently per order: targets are recorded once, in the audit log, before any pool changes. */
async function extendPools(poolIds: string[], months: number, actorId: string, orderId: string): Promise<Record<string, string>> {
  const { data: recorded } = await admin()
    .from("audit_log")
    .select("detail")
    .eq("action", "seat_hold_extended")
    .eq("detail->>orderId", orderId)
    .limit(1)
    .maybeSingle();
  let holds = (recorded?.detail as { holds?: Record<string, string> } | undefined)?.holds;
  const { data: pools } = await admin().from("seat_pools").select("id, hold_until").in("id", poolIds);
  if (!holds) {
    const now = new Date();
    holds = Object.fromEntries((pools ?? []).map((pool) => [pool.id as string, nextHoldUntil(new Date(pool.hold_until as string), months, now).toISOString()]));
    const { error } = await admin().from("audit_log").insert({ actor_id: actorId, action: "seat_hold_extended", detail: { orderId, months, holds } });
    if (error) throw internal(error);
  }
  for (const pool of pools ?? []) {
    const target = holds[pool.id as string];
    if (target && new Date(pool.hold_until as string).getTime() < new Date(target).getTime()) {
      const { error } = await admin().from("seat_pools").update({ hold_until: target }).eq("id", pool.id);
      if (error) throw internal(error);
    }
  }
  return holds;
}

/**
 * An organisation extends the hold on one course's seats nobody has taken up yet. One flat
 * admin fee covers all of them. With a fee this starts a Payfast checkout (the holds move once
 * the payment is confirmed); with no fee it extends straight away.
 */
export async function holdExtensionCheckout(
  user: AppUser,
  courseId: string,
  origin: string,
): Promise<{ free: true } | { free: false; url: string; fields: PayfastFields; orderId: string }> {
  assertOrgPermission(user, "buy_seats");
  if (!user.organisationId) throw new Error("Only an organisation admin can extend a seat hold");
  if (!user.emailConfirmed) throw new Error("Confirm your email before paying. Use the link we sent you.");
  const pools = await heldPools(user.organisationId, courseId);
  if (pools.length === 0) throw new Error("No seats on this course are waiting to be taken up, so there's nothing to hold.");
  const config = await settings();
  const course = await courseById(courseId);
  const fee = config.hold_extension_fee_cents;
  const months = config.hold_extension_months;
  const free = fee === 0;
  const { data: order, error } = await admin()
    .from("orders")
    .insert({
      payer_user_id: user.id,
      organisation_id: user.organisationId,
      course_id: courseId,
      type: "hold_extension",
      quantity: 1,
      unit_amount_cents: fee,
      amount_cents: fee,
      refund_percent: course.refund_percent,
      access_months: null,
      // A free extension needs no payment or invoice.
      ...(free ? { status: "paid", invoice_status: "complete" } : {}),
      metadata: {
        poolIds: pools.map((pool) => pool.id),
        months,
        unused: pools.reduce((sum, pool) => sum + pool.unused, 0),
        waiting: pools.reduce((sum, pool) => sum + pool.waiting, 0),
      },
    })
    .select("*")
    .single();
  if (error || !order) throw internal(error, "Could not start the extension");
  if (free) {
    await applyHoldExtension(order as Order);
    await must(admin().from("orders").update({ provision_status: "complete", provision_error: null }).eq("id", order.id));
    return { free: true };
  }
  const fields = checkoutFields(order as Order, course, user, origin, "/client?tab=seats&paid=1");
  return { free: false, url: payfastProcessUrl(), fields, orderId: order.id };
}

export async function applyHoldExtension(order: Order): Promise<void> {
  const poolIds = order.metadata.poolIds ?? [];
  if (poolIds.length === 0) throw new Error("Hold extension has no seat purchases");
  await extendPools(poolIds, order.metadata.months ?? 1, order.payer_user_id, order.id);
}

export type AdminHoldRequest = {
  id: string;
  createdAt: string;
  organisation: string;
  courseTitle: string;
  unused: number;
  waiting: number;
  months: number;
  feeCents: number;
  status: string;
  provisionStatus: string;
  newHoldUntil: string | null;
};

export type AdminHoldPool = {
  id: string;
  organisation: string;
  courseTitle: string;
  seatsPurchased: number;
  unused: number;
  waiting: number;
  holdUntil: string;
};

/** The admin Seats tab: organisations' hold extension requests, and the seat purchases still holding seats. */
export async function adminHolds(): Promise<{ requests: AdminHoldRequest[]; pools: AdminHoldPool[] }> {
  const [{ data: orders }, { data: pools }] = await Promise.all([
    admin().from("orders").select("*").eq("type", "hold_extension").order("created_at", { ascending: false }).limit(100),
    admin().from("seat_pools").select("*").order("hold_until").limit(300),
  ]);
  const poolIds = (pools ?? []).map((pool) => pool.id as string);
  const orderIds = (orders ?? []).map((order) => order.id as string);
  const [{ data: invited }, { data: audits }, { data: orgs }, { data: courses }] = await Promise.all([
    poolIds.length ? admin().from("seat_assignments").select("seat_pool_id").in("seat_pool_id", poolIds).eq("status", "invited") : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    orderIds.length
      ? admin().from("audit_log").select("detail").eq("action", "seat_hold_extended").in("detail->>orderId", orderIds)
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    admin().from("organisations").select("id, name"),
    admin().from("courses").select("id, title"),
  ]);
  const orgName = new Map((orgs ?? []).map((org) => [org.id as string, org.name as string]));
  const courseTitle = new Map((courses ?? []).map((course) => [course.id as string, course.title as string]));
  const waitingIn = new Map<string, number>();
  for (const row of invited ?? []) waitingIn.set(row.seat_pool_id as string, (waitingIn.get(row.seat_pool_id as string) ?? 0) + 1);
  const newHold = new Map<string, string>();
  for (const row of audits ?? []) {
    const detail = row.detail as { orderId?: string; holds?: Record<string, string> };
    const dates = Object.values(detail.holds ?? {}).sort();
    if (detail.orderId && dates.length) newHold.set(detail.orderId, dates[0]);
  }
  return {
    requests: ((orders ?? []) as (Order & { created_at: string })[]).map((order) => ({
      id: order.id,
      createdAt: order.created_at,
      organisation: orgName.get(order.organisation_id ?? "") ?? "Organisation",
      courseTitle: courseTitle.get(order.course_id) ?? "Course",
      unused: order.metadata.unused ?? 0,
      waiting: order.metadata.waiting ?? 0,
      months: order.metadata.months ?? 1,
      feeCents: order.amount_cents,
      status: order.status,
      provisionStatus: order.provision_status,
      newHoldUntil: newHold.get(order.id) ?? null,
    })),
    pools: (pools ?? [])
      .map((pool) => ({
        id: pool.id as string,
        organisation: orgName.get(pool.organisation_id as string) ?? "Organisation",
        courseTitle: courseTitle.get(pool.course_id as string) ?? "Course",
        seatsPurchased: pool.seats_purchased as number,
        unused: pool.seats_left as number,
        waiting: waitingIn.get(pool.id as string) ?? 0,
        holdUntil: pool.hold_until as string,
      }))
      .filter((pool) => pool.unused + pool.waiting > 0),
  };
}

/** What the Terms say about seat holds, from the current settings. */
export async function seatHoldTerms(): Promise<{ holdMonths: number; feeCents: number; extensionMonths: number }> {
  const config = await settings();
  return { holdMonths: config.seat_hold_months, feeCents: config.hold_extension_fee_cents, extensionMonths: config.hold_extension_months };
}

export async function extendHold(poolId: string, months: number): Promise<void> {
  const { data: pool } = await admin().from("seat_pools").select("hold_until").eq("id", poolId).single();
  if (!pool) throw new Error("Seat purchase not found");
  const next = nextHoldUntil(new Date(pool.hold_until as string), months, new Date());
  await must(admin().from("seat_pools").update({ hold_until: next.toISOString() }).eq("id", poolId), "Could not extend the hold");
}
