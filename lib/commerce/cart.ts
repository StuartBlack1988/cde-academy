/**
 * The cart: what a person has chosen to buy, priced afresh each time it's shown and again at
 * checkout (priceLine), and paid for in one or two Payfast payments (lib/cart-rules.ts decides
 * which lines a payment takes and who each line is invoiced to). A signed-out visitor's cart is
 * a signed cookie of courses to enrol on, merged into their cart when they log in.
 */
import { type AppUser } from "../accounts";
import {
  billToIssue,
  type Buyer,
  canChangeBillTo,
  type Capacity,
  capacityOf,
  cartParties,
  type CartLine,
  combineLine,
  defaultBillTo,
  guestLinesToAdd,
  heldLines,
  type HoldAction,
  isOrganisationLine,
  type LineType,
  linesToPay,
  MAX_CART_LINES,
  mayBillTo,
  PAYMENT_HOLD_MINUTES,
  readGuestCart,
  signGuestCart,
} from "../cart-rules";
import { signingKey } from "../crypto";
import { admin, must } from "../db";
import { forLog, InternalError, internal } from "../errors";
import { TERMS_VERSION } from "../legal";
import { payfastProcessUrl, type PayfastFields } from "../payfast";
import { checkoutFields } from "./checkout";
import { type LineRequest, priceLine, type PricedLine } from "./pricing";
import { type Course, startCheckout } from "./shared";

/** The cookie holding a signed-out visitor's cart. */
export const GUEST_CART_COOKIE = "cde_cart";

export function guestCartIds(cookie: string | undefined): string[] {
  return readGuestCart(cookie, signingKey("guest-cart"));
}

export function guestCartCookie(productIds: string[]): string {
  return signGuestCart(productIds, signingKey("guest-cart"));
}

export function buyerOf(user: AppUser): Buyer {
  return {
    organisationId: user.organisationId,
    canBuyForOrganisation: Boolean(user.organisationId) && user.roles.includes("client") && user.orgPermissions.includes("buy_seats"),
  };
}

/** courseId: the product's course; null for a download. */
type StoredLine = CartLine & { id: string; courseId: string | null; updatedAt: string };

async function storedLines(userId: string): Promise<StoredLine[]> {
  const { data, error } = await admin()
    .from("cart_items")
    .select("*, products!inner(course_id)")
    .eq("user_id", userId)
    .order("added_at");
  if (error) throw internal(error, "Could not load your cart.");
  return (data ?? []).map((row) => ({
    id: row.id,
    lineType: row.line_type,
    productId: row.product_id,
    courseId: (row.products as { course_id: string | null }).course_id,
    organisationId: row.organisation_id,
    billToOrganisationId: row.bill_to_organisation_id,
    quantity: row.quantity,
    months: row.months,
    enrolmentIds: row.enrolment_ids,
    holdAction: row.hold_action as HoldAction | null,
    updatedAt: row.updated_at,
  }));
}

/** The person's lines held by a payment still open (see heldLines), by line id. */
async function paymentHolds(userId: string): Promise<Map<string, { checkoutId: string; until: string }>> {
  const since = new Date(Date.now() - PAYMENT_HOLD_MINUTES * 60_000).toISOString();
  const { data, error } = await admin()
    .from("checkouts")
    .select("id, cart_item_ids, created_at, cart_released_at")
    .eq("payer_user_id", userId)
    .eq("status", "pending")
    .is("cart_released_at", null)
    .gt("created_at", since);
  if (error) throw internal(error, "Could not load your cart.");
  return heldLines(
    (data ?? []).map((row) => ({ checkoutId: row.id, cartItemIds: row.cart_item_ids, startedAt: row.created_at, releasedAt: row.cart_released_at })),
    new Date(),
  );
}

const IN_PAYMENT = "A payment for this is in progress. It leaves your cart once Payfast confirms it.";

async function assertNotHeld(userId: string, lineId: string): Promise<void> {
  if ((await paymentHolds(userId)).has(lineId)) throw new Error(IN_PAYMENT);
}

/**
 * Lets a person pay again for lines held by a payment they didn't finish (they came back from
 * Payfast having cancelled, or say they left without paying). The payment itself stays open:
 * if Payfast does confirm it later, it's still recorded.
 */
export async function releasePayment(user: AppUser, checkoutId: string): Promise<void> {
  const { error } = await admin()
    .from("checkouts")
    .update({ cart_released_at: new Date().toISOString() })
    .eq("id", checkoutId)
    .eq("payer_user_id", user.id)
    .eq("status", "pending")
    .is("cart_released_at", null);
  if (error) throw internal(error, "Could not update your cart.");
}

/** How many lines the cart holds, for the header. */
export async function cartCount(user: AppUser | null, guestCookie: string | undefined): Promise<number> {
  if (!user) return guestCartIds(guestCookie).length;
  const { count, error } = await admin().from("cart_items").select("id", { count: "exact", head: true }).eq("user_id", user.id);
  if (error) return 0;
  return count ?? 0;
}

const issueOf = (error: unknown) => (error instanceof InternalError ? error.publicMessage : error instanceof Error ? error.message : "This can't be bought right now.");

function requestFor(line: CartLine & { courseId: string | null }): LineRequest {
  return {
    lineType: line.lineType,
    courseId: line.courseId ?? undefined,
    productId: line.productId,
    quantity: line.quantity,
    months: line.months ?? undefined,
    enrolmentIds: line.enrolmentIds,
    holdAction: line.holdAction ?? undefined,
    billToOrganisationId: line.billToOrganisationId,
  };
}

export type CartLineView = {
  /** The cart line's id; for a signed-out visitor, the product id. */
  id: string;
  lineType: LineType;
  /** The course's or download's page. */
  href: string | null;
  title: string;
  /** What the line is, without the course title, e.g. "5 seats" or "3 months access". */
  detail: string;
  quantity: number;
  months: number | null;
  learners: number;
  holdAction: HoldAction | null;
  /** Null when the line can't be priced (see issue). */
  amountCents: number | null;
  unitCents: number | null;
  /** The lapsed extension admin fee included in amountCents. */
  lapsedFeeCents: number;
  /** Why this line can't be paid for as it stands; it must be changed or removed first. */
  issue: string | null;
  billToOrganisationId: string | null;
  capacity: Capacity;
  canChangeBillTo: boolean;
  /** The issue is that it can no longer be invoiced to the organisation: it can be invoiced to the person instead. */
  canBillToSelf: boolean;
  /** A payment for this line is open: it can't be paid for again or changed until then. */
  payment: { checkoutId: string; until: string } | null;
};

export type CartView = {
  signedIn: boolean;
  emailConfirmed: boolean;
  buyerName: string | null;
  /** The buyer's organisation, when they may invoice it. */
  organisation: { id: string; name: string } | null;
  lines: CartLineView[];
  /** Of the lines that can be paid for now (not those in an open payment). */
  parties: { organisation: boolean; personal: boolean; both: boolean };
  totals: { organisationCents: number; personalCents: number; totalCents: number };
};

function view(line: Pick<CartLine, "lineType" | "quantity" | "months" | "enrolmentIds" | "holdAction" | "billToOrganisationId">, id: string, extra: Partial<CartLineView>): CartLineView {
  return {
    id,
    lineType: line.lineType,
    href: null,
    title: line.lineType === "download" ? "Download" : "Course",
    detail: "",
    quantity: line.quantity,
    months: line.months,
    learners: line.enrolmentIds.length,
    holdAction: line.holdAction,
    amountCents: null,
    unitCents: null,
    lapsedFeeCents: 0,
    issue: null,
    billToOrganisationId: line.billToOrganisationId,
    capacity: capacityOf(line),
    canChangeBillTo: false,
    canBillToSelf: false,
    payment: null,
    ...extra,
  };
}

/** "Course: 5 seats" → "5 seats"; "Course (3 months access)" → "3 months access". */
function detailOf(description: string, title: string): string {
  if (!description.startsWith(title)) return description;
  return description.slice(title.length).replace(/^[:\s(]+/, "").replace(/\)$/, "");
}

function pricedView(priced: PricedLine): Partial<CartLineView> {
  const lapsed = (priced.line.metadata.lapsedEnrolmentIds?.length ?? 0) * (priced.line.metadata.lapsedFeeCents ?? 0);
  return {
    href: priced.href,
    title: priced.title,
    detail: detailOf(priced.description, priced.title),
    amountCents: priced.line.amount_cents,
    unitCents: priced.line.unit_amount_cents,
    lapsedFeeCents: lapsed,
  };
}

type GuestProduct = {
  kind: "course" | "download";
  title: string;
  href: string | null;
  priceCents: number | null;
  detail: string;
  available: boolean;
};

/** The products in a signed-out visitor's cart, priced as anyone would pay. */
async function guestProducts(productIds: string[]): Promise<Map<string, GuestProduct>> {
  if (productIds.length === 0) return new Map();
  const { data, error } = await admin()
    .from("products")
    .select("id, kind, active, title, slug, price_cents, courses(*)")
    .in("id", productIds);
  if (error) throw internal(error, "Could not load your cart.");
  const map = new Map<string, GuestProduct>();
  for (const row of data ?? []) {
    if (row.kind === "course") {
      const course = row.courses as unknown as Course | null;
      if (!course) continue;
      map.set(row.id, {
        kind: "course",
        title: course.title,
        href: `/courses/${course.slug}`,
        priceCents: course.individual_price_cents,
        detail: `${course.access_months} months access`,
        available: course.published,
      });
    } else if (row.kind === "download" && row.title) {
      map.set(row.id, {
        kind: "download",
        title: row.title,
        href: row.slug ? `/resources/${row.slug}` : null,
        priceCents: row.price_cents,
        detail: "PDF",
        available: row.active && row.price_cents !== null,
      });
    }
  }
  return map;
}

function totals(lines: CartLineView[]): CartView["totals"] {
  const sum = (capacity: Capacity) => lines.filter((line) => line.capacity === capacity).reduce((total, line) => total + (line.amountCents ?? 0), 0);
  const organisationCents = sum("organisation");
  const personalCents = sum("personal");
  return { organisationCents, personalCents, totalCents: organisationCents + personalCents };
}

/** The cart as the /cart page shows it: every line priced now, with anything that stops it being paid for. */
export async function cartView(user: AppUser | null, guestCookie: string | undefined): Promise<CartView> {
  if (!user) {
    const ids = guestCartIds(guestCookie);
    const products = await guestProducts(ids);
    const lines = ids.map((productId) => {
      const product = products.get(productId);
      const lineType: LineType = product?.kind === "download" ? "download" : "enrolment";
      const base = { lineType, quantity: 1, months: null, enrolmentIds: [], holdAction: null, billToOrganisationId: null };
      const gone = "This is no longer available. Remove it.";
      if (!product || !product.available) return view(base, productId, product ? { title: product.title, issue: gone } : { issue: gone });
      return view(base, productId, {
        href: product.href,
        title: product.title,
        detail: product.detail,
        amountCents: product.priceCents,
        unitCents: product.priceCents,
      });
    });
    return { signedIn: false, emailConfirmed: false, buyerName: null, organisation: null, lines, parties: cartParties(lines), totals: totals(lines) };
  }

  const buyer = buyerOf(user);
  const [stored, holds] = await Promise.all([storedLines(user.id), paymentHolds(user.id)]);
  const lines: CartLineView[] = [];
  for (const line of stored) {
    const payment = holds.get(line.id) ?? null;
    // A line being paid for can't be changed, so it shows no choices or problems until then.
    const changeable = !payment && canChangeBillTo(buyer, line);
    const billIssue = payment ? null : billToIssue(buyer, line);
    const canBillToSelf = Boolean(billIssue) && !isOrganisationLine(line.lineType) && line.billToOrganisationId !== null;
    try {
      const priced = await priceLine(user, requestFor(canBillToSelf ? { ...line, billToOrganisationId: null } : line));
      lines.push(view(line, line.id, { ...pricedView(priced), canChangeBillTo: changeable, canBillToSelf, issue: billIssue, payment }));
    } catch (error) {
      if (error instanceof InternalError) console.error("Pricing a cart line failed", forLog(error));
      lines.push(view(line, line.id, { canChangeBillTo: changeable, canBillToSelf, issue: payment ? null : (billIssue ?? issueOf(error)), payment }));
    }
  }
  const payable = lines.filter((line) => !line.payment);
  let organisation: CartView["organisation"] = null;
  if (buyer.canBuyForOrganisation && buyer.organisationId) {
    const { data } = await admin().from("organisations").select("id, name").eq("id", buyer.organisationId).maybeSingle();
    if (data) organisation = { id: data.id, name: data.name };
  }
  return {
    signedIn: true,
    emailConfirmed: user.emailConfirmed,
    buyerName: user.name,
    organisation,
    lines,
    parties: cartParties(payable),
    totals: totals(payable),
  };
}

/** What the "Add to cart" buttons send: a course line names its course, a download its product. */
export type AddRequest = {
  lineType: LineType;
  courseId?: string;
  productId?: string;
  quantity?: number;
  months?: number;
  enrolmentIds?: string[];
  holdAction?: HoldAction;
};

/** The id of the course with this slug, for buttons that know the course by its slug. */
export async function courseIdForSlug(slug: string | undefined): Promise<string> {
  if (!slug) throw new Error("Choose a course.");
  const { data, error } = await admin().from("courses").select("id").eq("slug", slug).maybeSingle();
  if (error) throw internal(error);
  if (!data) throw new Error("This course isn't available to buy.");
  return data.id;
}

async function productForCourse(courseId: string): Promise<string> {
  const { data, error } = await admin().from("products").select("id").eq("course_id", courseId).maybeSingle();
  if (error) throw internal(error);
  if (!data) throw new Error("This course isn't available to buy.");
  return data.id;
}

/**
 * Adds a line to a signed-in person's cart, after checking they may buy it now (priceLine), and
 * joins it to a line already there where the rules say so. Returns the cart's line count.
 */
export async function addToCart(user: AppUser, request: AddRequest): Promise<number> {
  const buyer = buyerOf(user);
  const organisationId = isOrganisationLine(request.lineType) ? user.organisationId : null;
  const lineType = request.lineType;
  let productId: string;
  if (lineType === "download") {
    if (!request.productId) throw new Error("Choose a download.");
    productId = request.productId;
  } else {
    if (!request.courseId) throw new Error("Choose a course.");
    productId = await productForCourse(request.courseId);
  }
  const draft: CartLine = {
    lineType,
    productId,
    organisationId,
    billToOrganisationId: null,
    quantity: lineType === "seats" ? (request.quantity ?? 1) : 1,
    months: lineType === "individual_extension" || lineType === "org_extension" ? (request.months ?? 1) : null,
    enrolmentIds: lineType === "individual_extension" || lineType === "org_extension" ? [...new Set(request.enrolmentIds ?? [])] : [],
    holdAction: lineType === "hold_extension" ? (request.holdAction ?? "extend") : null,
  };
  draft.billToOrganisationId = defaultBillTo(buyer, draft);
  const stored = await storedLines(user.id);
  const line = combineLine(stored, draft);
  if (line.id) await assertNotHeld(user.id, line.id);
  // Checked as the line will be stored, e.g. the seats added together.
  const priced = await priceLine(user, requestFor({ ...line, courseId: request.courseId ?? null }));
  if (lineType === "hold_extension" && priced.line.amount_cents === 0) {
    throw new Error("There's no fee for this, so it needs no payment. Refresh the Seats tab and use its button.");
  }
  const row = {
    organisation_id: line.organisationId,
    bill_to_organisation_id: line.billToOrganisationId,
    quantity: line.quantity,
    months: line.months,
    enrolment_ids: line.enrolmentIds,
    hold_action: line.holdAction,
  };
  const { error } = line.id
    ? await admin().from("cart_items").update(row).eq("id", line.id).eq("user_id", user.id)
    : await admin().from("cart_items").insert({ ...row, user_id: user.id, line_type: line.lineType, product_id: line.productId });
  if (error) {
    if (error.code === "23505") throw new Error("This is already in your cart.");
    throw internal(error, "Could not add this to your cart.");
  }
  return line.id ? stored.length : stored.length + 1;
}

async function ownLine(user: AppUser, id: string): Promise<StoredLine> {
  const line = (await storedLines(user.id)).find((row) => row.id === id);
  if (!line) throw new Error("That item is no longer in your cart.");
  return line;
}

/** Changes a line's seats, months, or (personal lines only) who it's invoiced to. */
export async function updateCartLine(
  user: AppUser,
  id: string,
  change: { quantity?: number; months?: number; billTo?: Capacity },
): Promise<void> {
  const line = await ownLine(user, id);
  await assertNotHeld(user.id, id);
  const next = { ...line };
  if (change.quantity !== undefined) {
    if (line.lineType !== "seats") throw new Error("Only seats have a number to change.");
    next.quantity = change.quantity;
  }
  if (change.months !== undefined) {
    if (line.lineType !== "individual_extension" && line.lineType !== "org_extension") throw new Error("Only extensions have months to change.");
    next.months = change.months;
  }
  if (change.billTo !== undefined) {
    const buyer = buyerOf(user);
    if (!mayBillTo(buyer, line, change.billTo)) throw new Error("Who this is invoiced to can't be changed.");
    next.billToOrganisationId = change.billTo === "organisation" ? buyer.organisationId : null;
  }
  // Refuses a quantity, months or invoice choice the person may not have.
  await priceLine(user, requestFor(next));
  const { error } = await admin()
    .from("cart_items")
    .update({ quantity: next.quantity, months: next.months, bill_to_organisation_id: next.billToOrganisationId })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) throw internal(error, "Could not update your cart.");
}

export async function removeFromCart(user: AppUser, id: string): Promise<void> {
  await assertNotHeld(user.id, id);
  const { error } = await admin().from("cart_items").delete().eq("id", id).eq("user_id", user.id);
  if (error) throw internal(error, "Could not update your cart.");
}

/**
 * Moves a signed-out visitor's courses and downloads into their cart once they're signed in
 * (logging in, setting a password at registration, accepting a seat). Ones already in the cart
 * are skipped; one they can't buy is still added, and the cart says why. Never throws: the
 * guest cart is a convenience, and losing it must not stop the person signing in.
 */
export async function mergeGuestCart(user: AppUser, guestCookie: string | undefined): Promise<void> {
  try {
    const ids = guestCartIds(guestCookie);
    if (ids.length === 0) return;
    const stored = await storedLines(user.id);
    const add = guestLinesToAdd(stored, ids);
    const { data: products } = add.length ? await admin().from("products").select("id, kind").in("id", add) : { data: [] };
    const kinds = new Map((products ?? []).map((row) => [row.id, row.kind]));
    // Enrolments and downloads are both personal lines, so they default the same way.
    const billTo = defaultBillTo(buyerOf(user), { lineType: "enrolment", organisationId: null });
    const rows = add
      .filter((id) => kinds.has(id))
      .map((productId) => ({
        user_id: user.id,
        line_type: kinds.get(productId) === "download" ? ("download" as const) : ("enrolment" as const),
        product_id: productId,
        bill_to_organisation_id: billTo,
      }));
    for (const row of rows) {
      const { error } = await admin().from("cart_items").insert(row);
      // Already there (a second sign-in racing this one) is fine.
      if (error && error.code !== "23505") console.error("Merging a guest cart failed", forLog(error));
    }
  } catch (error) {
    console.error("Merging a guest cart failed", forLog(error));
  }
}

/** A signed-out visitor's cart with one more course or download; refused when it's full, as a signed-in cart is. */
export function addToGuestCart(ids: string[], productId: string): string[] {
  if (ids.includes(productId)) throw new Error("This is already in your cart.");
  if (ids.length >= MAX_CART_LINES) throw new Error(`Your cart holds up to ${MAX_CART_LINES} items. Remove some first.`);
  return [...ids, productId];
}

export type CartCheckout = { free: true } | { free: false; url: string; fields: PayfastFields };

/**
 * Pays for the cart, or for the chosen capacity's lines with separate payments. Every line is
 * priced again; any line that can't be bought stops the payment and is named. A total of R0 is
 * recorded as paid at once (the caller runs the worker); otherwise this returns the Payfast form.
 */
/**
 * Starts paying for the cart (or, with separate payments, one capacity's part of it). A payment
 * that includes a download needs `licence`: the person ticked the Digital content licence, and
 * the Terms version it is part of is recorded on the checkout.
 */
export async function checkoutCart(
  user: AppUser,
  choice: { separate: boolean; capacity: Capacity; licence?: boolean },
  origin: string,
): Promise<CartCheckout> {
  if (!user.emailConfirmed) throw new Error("Confirm your email before paying. Use the link we sent you.");
  const buyer = buyerOf(user);
  const [stored, holds] = await Promise.all([storedLines(user.id), paymentHolds(user.id)]);
  // Lines already in an open payment can't be paid for again (see releasePayment).
  const open = stored.filter((line) => !holds.has(line.id));
  if (stored.length > 0 && open.length === 0) throw new Error("A payment for everything in your cart is in progress. It leaves your cart once Payfast confirms it.");
  const chosen = linesToPay(open, choice);
  const priced: PricedLine[] = [];
  for (const line of chosen) {
    const billIssue = billToIssue(buyer, line);
    let result: PricedLine | null = null;
    let problem = billIssue;
    if (!problem) {
      try {
        result = await priceLine(user, requestFor(line));
      } catch (error) {
        if (error instanceof InternalError) throw error;
        problem = issueOf(error);
      }
    }
    if (!result || problem) {
      const { data: product } = await admin().from("products").select("title, courses(title)").eq("id", line.productId).maybeSingle();
      const title = product?.title ?? (product?.courses as { title: string } | null)?.title;
      throw new Error(`${title ?? "An item in your cart"}: ${problem}`);
    }
    priced.push(result);
  }
  const hasDownload = priced.some((line) => line.line.type === "download_purchase");
  if (hasDownload && !choice.licence) throw new Error("Tick the box to accept the Digital content licence.");
  const free = priced.every((line) => line.line.amount_cents === 0);
  const checkout = await startCheckout(
    user.id,
    priced.map((line) => line.line),
    { paid: free, cartItemIds: chosen.map((line) => line.id) },
  );
  // Recorded before Payfast's form is handed out, so no download is paid for without it.
  if (hasDownload) {
    await must(
      admin().from("checkouts").update({ licence_version: TERMS_VERSION, licence_accepted_at: new Date().toISOString() }).eq("id", checkout.checkoutId),
      "Could not start the payment. Please try again.",
    );
  }
  if (free) {
    const { error } = await admin().from("cart_items").delete().in("id", chosen.map((line) => line.id)).eq("user_id", user.id);
    if (error) console.error("Clearing a free checkout from the cart failed", forLog(error));
    return { free: true };
  }
  const descriptions = priced.map((line) => line.description);
  const fields = checkoutFields(checkout, descriptions, user, origin, { returnPath: "/cart?paid=1", cancelPath: `/cart?cancelled=${checkout.checkoutId}` });
  return { free: false, url: payfastProcessUrl(), fields };
}
