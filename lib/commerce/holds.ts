/** Seat holds: how long unused seats are kept, and paid extensions and reinstatements of the hold. */
import { holdExtendableFrom, holdStage, nextEndDate } from "../access";
import { type AppUser, assertOrgPermission } from "../accounts";
import { admin, logIfFailed, must } from "../db";
import { forLog, internal } from "../errors";
import { noticeEmail } from "../emails";
import { formatDate } from "../format";
import { sendMail } from "../mailer";
import { type PayfastFields, payfastProcessUrl } from "../payfast";
import { checkoutFields } from "./checkout";
import { courseById, type Order, settings, startCheckout } from "./shared";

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

/**
 * What an organisation can do with a hold: "extend" covers the holds in their last month,
 * "reinstate" the ones that have lapsed. "any" (an admin recording a payment) takes either.
 */
export type HoldAction = "extend" | "reinstate" | "any";

/** The held pools that action covers: holds in their last month for "extend", lapsed ones for "reinstate". */
export async function extendablePools(organisationId: string, courseId: string, action: HoldAction = "any") {
  const all = await heldPools(organisationId, courseId);
  if (all.length === 0) throw new Error("No seats on this course are waiting to be taken up, so there's nothing to hold.");
  const now = new Date();
  const pools = all.filter((pool) => {
    const stage = holdStage(new Date(pool.holdUntil), now);
    return action === "any" ? true : action === "extend" ? stage === "extendable" : stage === "lapsed";
  });
  if (pools.length === 0) {
    if (action === "reinstate") throw new Error("None of these seats' holds have lapsed, so there's nothing to reinstate.");
    const from = all.map((pool) => holdExtendableFrom(new Date(pool.holdUntil)).toISOString()).sort()[0];
    throw new Error(
      all.every((pool) => holdStage(new Date(pool.holdUntil), now) === "lapsed")
        ? "This hold has lapsed. Reinstate it instead."
        : `You can extend this hold from ${formatDate(from)}, a month before it ends.`,
    );
  }
  return pools;
}

/** Moves each pool's hold on by `months`, idempotently per order: targets are recorded once, in the audit log, before any pool changes. */
async function extendPools(poolIds: string[], months: number, actorId: string, orderId: string): Promise<{ holds: Record<string, string>; first: boolean }> {
  const { data: recorded } = await admin()
    .from("audit_log")
    .select("detail")
    .eq("action", "seat_hold_extended")
    .eq("detail->>orderId", orderId)
    .limit(1)
    .maybeSingle();
  let holds = (recorded?.detail as { holds?: Record<string, string> } | undefined)?.holds;
  const first = !holds;
  const { data: pools } = await admin().from("seat_pools").select("id, hold_until").in("id", poolIds);
  if (!holds) {
    // A running hold moves on from its hold date; a lapsed one is reinstated from today (when the payment lands).
    const now = new Date();
    holds = Object.fromEntries((pools ?? []).map((pool) => [pool.id as string, nextEndDate(new Date(pool.hold_until as string), months, now).toISOString()]));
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
  return { holds, first };
}

/**
 * An organisation extends the hold on one course's seats nobody has taken up yet ("extend", in
 * the last month before the hold date), or reinstates holds that have lapsed ("reinstate"). One
 * flat admin fee covers all of them either way. With a fee this starts a Payfast checkout (the holds
 * move once the payment is confirmed); with no fee it happens straight away. The admins are emailed
 * about each reinstatement.
 */
export async function holdExtensionCheckout(
  user: AppUser,
  courseId: string,
  origin: string,
  action: "extend" | "reinstate" = "extend",
): Promise<{ free: true } | { free: false; url: string; fields: PayfastFields; orderId: string }> {
  assertOrgPermission(user, "buy_seats");
  if (!user.organisationId) throw new Error(`Only an organisation admin can ${action} a seat hold`);
  if (!user.emailConfirmed) throw new Error("Confirm your email before paying. Use the link we sent you.");
  const config = await settings();
  const months = config.hold_extension_months;
  const pools = await extendablePools(user.organisationId, courseId, action);
  const course = await courseById(courseId);
  const fee = action === "reinstate" ? config.hold_reinstatement_fee_cents : config.hold_extension_fee_cents;
  const free = fee === 0;
  // A free extension needs no payment or invoice (a R0 invoice is complete from the start).
  const checkout = await startCheckout(
    user.id,
    [
      {
        organisation_id: user.organisationId,
        bill_to_organisation_id: user.organisationId,
        course_id: courseId,
        type: "hold_extension",
        quantity: 1,
        unit_amount_cents: fee,
        amount_cents: fee,
        refund_percent: course.refund_percent,
        access_months: null,
        metadata: {
          poolIds: pools.map((pool) => pool.id),
          months,
          unused: pools.reduce((sum, pool) => sum + pool.unused, 0),
          waiting: pools.reduce((sum, pool) => sum + pool.waiting, 0),
          ...(action === "reinstate" ? { reinstatement: true } : {}),
        },
      },
    ],
    { paid: free, failureMessage: action === "reinstate" ? "Could not start the reinstatement" : "Could not start the extension" },
  );
  const order = checkout.orders[0];
  if (free) {
    await applyHoldExtension(order);
    await must(admin().from("orders").update({ provision_status: "complete", provision_error: null }).eq("id", order.id));
    return { free: true };
  }
  const fields = checkoutFields(checkout, order, course, user, origin, "/client?tab=seats&paid=1");
  return { free: false, url: payfastProcessUrl(), fields, orderId: order.id };
}

export async function applyHoldExtension(order: Order): Promise<void> {
  const poolIds = order.metadata.poolIds ?? [];
  if (poolIds.length === 0) throw new Error("Hold extension has no seat purchases");
  const { holds, first } = await extendPools(poolIds, order.metadata.months ?? 1, order.payer_user_id, order.id);
  // Once per order: a retry finds the holds already recorded and sends nothing.
  if (first && order.metadata.reinstatement) await notifyReinstated(order, holds);
}

/** Tells the admins that an organisation reinstated a lapsed seat hold. Never throws. */
async function notifyReinstated(order: Order, holds: Record<string, string>): Promise<void> {
  try {
    const [{ data: org }, course, { systemNotificationRecipients }] = await Promise.all([
      admin().from("organisations").select("name").eq("id", order.organisation_id ?? "").maybeSingle(),
      courseById(order.course_id),
      import("../profile"),
    ]);
    const base = process.env.APP_URL?.trim().replace(/\/$/, "");
    const seats = (order.metadata.unused ?? 0) + (order.metadata.waiting ?? 0);
    const until = Object.values(holds).sort()[0];
    const paid = order.amount_cents ? ` They paid the seat hold admin fee of R${(order.amount_cents / 100).toFixed(2)}.` : " There was no fee.";
    const detail = `${(org?.name as string | undefined) ?? "An organisation"} reinstated the lapsed hold on ${seats} ${seats === 1 ? "seat" : "seats"} for ${course.title}, now held until ${until ? formatDate(until) : "the new date"}.${paid}`;
    for (const to of await systemNotificationRecipients()) {
      await sendMail({
        to,
        ...noticeEmail({
          subject: "A seat hold was reinstated",
          heading: "Seat hold reinstated",
          message: base ? `${detail} See ${base}/admin?tab=seats.` : detail,
          origin: base,
        }),
      });
    }
  } catch (error) {
    console.error(`Reinstatement email for order ${order.id} failed`, forLog(error));
  }
}

export type AdminHoldRequest = {
  id: string;
  createdAt: string;
  organisation: string;
  courseTitle: string;
  unused: number;
  waiting: number;
  months: number;
  /** Reinstated lapsed holds, rather than extending running ones. */
  reinstatement: boolean;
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
export async function adminHolds(): Promise<{ requests: AdminHoldRequest[]; pools: AdminHoldPool[]; extensionMonths: number }> {
  const [{ data: orders }, { data: pools }, config] = await Promise.all([
    admin().from("orders").select("*").eq("type", "hold_extension").order("created_at", { ascending: false }).limit(100),
    admin().from("seat_pools").select("*").order("hold_until").limit(300),
    settings(),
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
    extensionMonths: config.hold_extension_months,
    requests: ((orders ?? []) as (Order & { created_at: string })[]).map((order) => ({
      id: order.id,
      createdAt: order.created_at,
      organisation: orgName.get(order.organisation_id ?? "") ?? "Organisation",
      courseTitle: courseTitle.get(order.course_id) ?? "Course",
      unused: order.metadata.unused ?? 0,
      waiting: order.metadata.waiting ?? 0,
      months: order.metadata.months ?? 1,
      reinstatement: Boolean(order.metadata.reinstatement),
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

/** What the Terms say about seat holds and lapsed extensions, from the current settings. */
export async function seatHoldTerms(): Promise<{ holdMonths: number; feeCents: number; reinstatementFeeCents: number; extensionMonths: number; lapsedExtensionFeeCents: number }> {
  const config = await settings();
  return {
    holdMonths: config.seat_hold_months,
    feeCents: config.hold_extension_fee_cents,
    reinstatementFeeCents: config.hold_reinstatement_fee_cents,
    extensionMonths: config.hold_extension_months,
    lapsedExtensionFeeCents: config.lapsed_extension_fee_cents,
  };
}

/**
 * Admin → Seats: extends a seat purchase's hold for free, by the hold extension months in the admin
 * profile, from the date the hold ends (or ended), not from today.
 */
export async function extendHold(actorId: string, poolId: string): Promise<string> {
  const { data: pool } = await admin().from("seat_pools").select("hold_until").eq("id", poolId).maybeSingle();
  if (!pool) throw new Error("Seat purchase not found");
  const months = (await settings()).hold_extension_months;
  const next = nextEndDate(new Date(pool.hold_until as string), months, new Date()).toISOString();
  // Only from the date just read, so a second click (or two admins at once) can't add the months twice.
  const { data: moved, error } = await admin().from("seat_pools").update({ hold_until: next }).eq("id", poolId).eq("hold_until", pool.hold_until).select("id");
  if (error) throw internal(error, "Could not extend the hold");
  if (!moved?.length) throw new Error("This hold was just changed. Refresh the page and try again.");
  await logIfFailed(admin().from("audit_log").insert({ actor_id: actorId, action: "seat_hold_extended_free", detail: { poolId, months, from: pool.hold_until, to: next } }), "Audit log");
  return next;
}
