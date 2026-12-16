/**
 * The cart's rules, with no database: how a new line joins the cart, who each line is invoiced
 * to, which lines a payment takes, and the signed cookie that holds a signed-out visitor's cart.
 * lib/commerce/cart.ts stores lines and prices them (priceLine); these decide everything else.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export type LineType = "enrolment" | "seats" | "individual_extension" | "org_extension" | "hold_extension" | "download";
export type HoldAction = "extend" | "reinstate";
/** Whose payment a line is in: the organisation's or the person's own. */
export type Capacity = "organisation" | "personal";

/** One cart line as stored: what was asked for and who it's invoiced to, never a price. */
export type CartLine = {
  /** Set once stored. */
  id?: string;
  lineType: LineType;
  productId: string;
  /** Whose seats, learners or seat hold the line is for; null for a person's own lines. */
  organisationId: string | null;
  /** Who the line is invoiced to; null = the person. */
  billToOrganisationId: string | null;
  quantity: number;
  months: number | null;
  enrolmentIds: string[];
  holdAction: HoldAction | null;
};

/** What the cart needs to know about the person buying. */
export type Buyer = {
  organisationId: string | null;
  /** An organisation admin with the buy_seats permission: may buy for, and invoice to, the organisation. */
  canBuyForOrganisation: boolean;
};

export const MAX_CART_LINES = 20;
/**
 * How long a started payment keeps its lines from being paid for again or changed, unless the
 * person comes back from Payfast having cancelled, or releases it. Payfast confirms a payment
 * within seconds; this covers someone still on its page.
 */
export const PAYMENT_HOLD_MINUTES = 30;
/** Keeps one checkout to a size a person would really buy; larger orders are arranged by EFT. */
export const MAX_SEATS_PER_ORDER = 1000;

/** Seats, learner extensions and seat holds are bought by an organisation and always invoiced to it. */
export function isOrganisationLine(lineType: LineType): boolean {
  return lineType === "seats" || lineType === "org_extension" || lineType === "hold_extension";
}

/** Who a new line is invoiced to: an organisation line's organisation; else the buyer's organisation if they buy for it, else themselves. */
export function defaultBillTo(buyer: Buyer, line: Pick<CartLine, "lineType" | "organisationId">): string | null {
  if (isOrganisationLine(line.lineType)) return line.organisationId;
  return buyer.canBuyForOrganisation && buyer.organisationId ? buyer.organisationId : null;
}

/** Only a personal line can be switched, and only by someone who may invoice their organisation. */
export function canChangeBillTo(buyer: Buyer, line: Pick<CartLine, "lineType">): boolean {
  return !isOrganisationLine(line.lineType) && buyer.canBuyForOrganisation && Boolean(buyer.organisationId);
}

/**
 * Whether this change of who a line is invoiced to is allowed: a personal line can always be
 * invoiced to the person themselves (the way out when they can no longer invoice their
 * organisation); to the organisation only as canChangeBillTo allows.
 */
export function mayBillTo(buyer: Buyer, line: Pick<CartLine, "lineType">, to: Capacity): boolean {
  if (isOrganisationLine(line.lineType)) return false;
  return to === "personal" || canChangeBillTo(buyer, line);
}

/** Why a line can't be invoiced as stored (e.g. the buyer lost buy_seats or left the organisation), or null. */
export function billToIssue(buyer: Buyer, line: Pick<CartLine, "lineType" | "organisationId" | "billToOrganisationId">): string | null {
  if (isOrganisationLine(line.lineType)) {
    if (!line.organisationId || line.billToOrganisationId !== line.organisationId) return "This must be invoiced to its organisation.";
    if (!buyer.canBuyForOrganisation || buyer.organisationId !== line.organisationId) {
      return "You can no longer buy for this organisation. Remove this line.";
    }
    return null;
  }
  if (!line.billToOrganisationId) return null;
  if (!buyer.canBuyForOrganisation || buyer.organisationId !== line.billToOrganisationId) {
    return "You can no longer invoice this to the organisation. Have it invoiced to you, or remove it.";
  }
  return null;
}

export function capacityOf(line: Pick<CartLine, "billToOrganisationId">): Capacity {
  return line.billToOrganisationId ? "organisation" : "personal";
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * Adds `line` to `cart`. Returns the line to store: a new one (no id), or an existing line it
 * joins (its id kept). Throws an Error saying why it can't be added.
 * - Seats for a course already in the cart add to that line's quantity.
 * - An extension of an enrolment already in the cart replaces it (new months); for learners,
 *   the same set of learners on the same course.
 * - A seat hold line replaces the course's existing one for the same action; extending and
 *   reinstating are separate lines, as they're for different pools.
 * - A course can be in the cart once to enrol on, and a download once.
 */
export function combineLine(cart: CartLine[], line: CartLine): CartLine {
  const sameOrg = (other: CartLine) => other.lineType === line.lineType && other.productId === line.productId && other.organisationId === line.organisationId;
  let existing: CartLine | undefined;
  switch (line.lineType) {
    case "enrolment":
      if (cart.some((other) => other.lineType === "enrolment" && other.productId === line.productId)) throw new Error("This course is already in your cart.");
      break;
    case "download":
      if (cart.some((other) => other.lineType === "download" && other.productId === line.productId)) throw new Error("This is already in your cart.");
      break;
    case "seats": {
      existing = cart.find(sameOrg);
      if (existing) {
        const quantity = existing.quantity + line.quantity;
        if (quantity > MAX_SEATS_PER_ORDER) throw new Error(`Buy at most ${MAX_SEATS_PER_ORDER} seats at a time, or contact us for more.`);
        return { ...existing, quantity };
      }
      break;
    }
    case "individual_extension":
      existing = cart.find((other) => other.lineType === "individual_extension" && other.enrolmentIds[0] === line.enrolmentIds[0]);
      break;
    case "org_extension":
      existing = cart.find((other) => sameOrg(other) && sameSet(other.enrolmentIds, line.enrolmentIds));
      break;
    case "hold_extension":
      existing = cart.find((other) => sameOrg(other) && other.holdAction === line.holdAction);
      break;
  }
  if (existing) return { ...line, id: existing.id, billToOrganisationId: existing.billToOrganisationId };
  if (cart.length >= MAX_CART_LINES) throw new Error(`Your cart holds up to ${MAX_CART_LINES} items. Pay for or remove some first.`);
  if (line.lineType === "seats" && line.quantity > MAX_SEATS_PER_ORDER) {
    throw new Error(`Buy at most ${MAX_SEATS_PER_ORDER} seats at a time, or contact us for more.`);
  }
  return line;
}

/** A started payment, as far as the cart cares: which lines it's for and whether it still holds them. */
export type OpenPayment = { checkoutId: string; cartItemIds: string[]; startedAt: string; releasedAt: string | null };

/**
 * The cart lines held by payments still open, each with its payment and when the hold ends. A
 * payment holds its lines for PAYMENT_HOLD_MINUTES unless released; a line in two (the first
 * released) belongs to the newer.
 */
export function heldLines(payments: OpenPayment[], now: Date): Map<string, { checkoutId: string; until: string }> {
  const held = new Map<string, { checkoutId: string; until: string }>();
  const newestFirst = [...payments].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  for (const payment of newestFirst) {
    if (payment.releasedAt) continue;
    const until = Date.parse(payment.startedAt) + PAYMENT_HOLD_MINUTES * 60_000;
    if (until <= now.getTime()) continue;
    for (const id of payment.cartItemIds) {
      if (!held.has(id)) held.set(id, { checkoutId: payment.checkoutId, until: new Date(until).toISOString() });
    }
  }
  return held;
}

/** Which capacities the cart has lines for. The separate payments switch and capacity choice show only when it has both. */
export function cartParties(lines: Pick<CartLine, "billToOrganisationId">[]): { organisation: boolean; personal: boolean; both: boolean } {
  const organisation = lines.some((line) => capacityOf(line) === "organisation");
  const personal = lines.some((line) => capacityOf(line) === "personal");
  return { organisation, personal, both: organisation && personal };
}

/**
 * The lines one payment takes. With separate payments (the default) and lines for both
 * capacities, only the chosen capacity's; otherwise all of them.
 */
export function linesToPay<T extends Pick<CartLine, "billToOrganisationId">>(lines: T[], choice: { separate: boolean; capacity: Capacity }): T[] {
  if (lines.length === 0) throw new Error("Your cart is empty.");
  if (!choice.separate || !cartParties(lines).both) return lines;
  const chosen = lines.filter((line) => capacityOf(line) === choice.capacity);
  if (chosen.length === 0) throw new Error("There is nothing in your cart to pay for in that capacity.");
  return chosen;
}

/** Lines grouped by who they're invoiced to (one invoice each), the organisation first, with totals. */
export function invoiceGroups<T extends Pick<CartLine, "billToOrganisationId"> & { amountCents: number }>(
  lines: T[],
): { billToOrganisationId: string | null; lines: T[]; totalCents: number }[] {
  const groups = new Map<string | null, T[]>();
  for (const line of lines) groups.set(line.billToOrganisationId, [...(groups.get(line.billToOrganisationId) ?? []), line]);
  return [...groups.entries()]
    .map(([billToOrganisationId, group]) => ({ billToOrganisationId, lines: group, totalCents: group.reduce((sum, line) => sum + line.amountCents, 0) }))
    .sort((a, b) => Number(b.billToOrganisationId !== null) - Number(a.billToOrganisationId !== null));
}

/** The guest cart's products (courses, downloads) to add to a signed-in cart: not already in it, within the line limit. */
export function guestLinesToAdd(stored: Pick<CartLine, "lineType" | "productId">[], guestProductIds: string[]): string[] {
  const have = new Set(stored.filter((line) => line.lineType === "enrolment" || line.lineType === "download").map((line) => line.productId));
  const room = Math.max(0, MAX_CART_LINES - stored.length);
  return [...new Set(guestProductIds)].filter((id) => !have.has(id)).slice(0, room);
}

// A signed-out visitor's cart is a cookie: the product ids they want (courses to enrol on,
// downloads), signed so it can't be edited into something else. Prices are never in it.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function signature(payload: string, key: string): string {
  return createHmac("sha256", key).update(`guest-cart:${payload}`).digest("base64url");
}

export function signGuestCart(productIds: string[], key: string): string {
  const ids = [...new Set(productIds.filter((id) => UUID.test(id)))].slice(0, MAX_CART_LINES);
  const payload = Buffer.from(JSON.stringify(ids)).toString("base64url");
  return `${payload}.${signature(payload, key)}`;
}

/** The product ids in a guest cart cookie; none if it's missing, malformed or tampered with. */
export function readGuestCart(value: string | undefined, key: string): string[] {
  if (!value) return [];
  const [payload, sent, extra] = value.split(".");
  if (!payload || !sent || extra !== undefined) return [];
  const expected = Buffer.from(signature(payload, key));
  const given = Buffer.from(sent);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return [];
  try {
    const ids: unknown = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (!Array.isArray(ids)) return [];
    return [...new Set(ids.filter((id): id is string => typeof id === "string" && UUID.test(id)))].slice(0, MAX_CART_LINES);
  } catch {
    return [];
  }
}
