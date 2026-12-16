/**
 * Pricing one thing someone wants to buy (a cart line): checks they may buy it and returns the
 * order line to create, with its price. Used to show the cart and again at checkout, so the
 * price paid is always worked out here, never in the browser.
 */
import { isOrganisationLine, type LineType, MAX_SEATS_PER_ORDER } from "../cart-rules";
import { accessLapsed, canExtend, enrolledMessage, enrolmentBlock } from "../access";
import { type AppUser, assertOrgPermission } from "../accounts";
import { emailHash } from "../crypto";
import { admin, type DbEnum } from "../db";
import { internal } from "../errors";
import { extendablePools } from "./holds";
import { ownIndividualEnrolment } from "./learners";
import { type CheckoutLine, type Course, type Enrolment, enrolmentFor, type Order, plural, settings, snapshot } from "./shared";

export { isOrganisationLine, MAX_SEATS_PER_ORDER };

/** One thing to buy, as a cart holds it: a course line names its course, a download its product. */
export type LineRequest = {
  lineType: LineType;
  courseId?: string;
  productId?: string;
  /** Seats to buy. */
  quantity?: number;
  /** Months of extension (course access). A seat hold's months come from the settings. */
  months?: number;
  enrolmentIds?: string[];
  holdAction?: "extend" | "reinstate";
  /** Who a personal line is invoiced to: the buyer's organisation, or null for themselves. Ignored for organisation lines. */
  billToOrganisationId?: string | null;
};

export type PricedLine = {
  line: CheckoutLine;
  /** Null for a download. */
  course: Course | null;
  /** The course's or download's title, and where its page is. */
  title: string;
  href: string | null;
  /** What the line is, for the cart, Payfast and the invoice. */
  description: string;
};

const ORDER_TYPE: Record<LineType, DbEnum<"order_type">> = {
  enrolment: "individual_enrolment",
  seats: "seat_purchase",
  individual_extension: "individual_extension",
  org_extension: "org_extension",
  hold_extension: "hold_extension",
  download: "download_purchase",
};

/** Refuses a course the person (or the invited email) is already on. */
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

/**
 * Who a personal line may be invoiced to: the buyer, or their organisation while they may buy
 * for it (buy_seats). Organisation lines always go to their organisation.
 */
function billTo(user: AppUser, request: LineRequest, organisationId: string | null): string | null {
  if (isOrganisationLine(request.lineType)) return organisationId;
  const wanted = request.billToOrganisationId ?? null;
  if (!wanted) return null;
  if (wanted !== user.organisationId || !user.roles.includes("client") || !user.orgPermissions.includes("buy_seats")) {
    throw new Error("You can't invoice this to that organisation. Choose to have it invoiced to you instead.");
  }
  return wanted;
}

/**
 * Checks `user` may buy the line now and prices it. Throws an Error whose message says why not,
 * written for the buyer.
 */
export async function priceLine(user: AppUser, request: LineRequest): Promise<PricedLine> {
  if (request.lineType === "download") return priceDownload(user, request);
  if (!request.courseId) throw new Error("Choose a course.");
  const { data: courseRow, error } = await admin().from("courses").select("*").eq("id", request.courseId).maybeSingle();
  if (error) throw internal(error);
  // An unpublished course is closed to new buyers, but people already on it can still extend.
  const buysNew = request.lineType === "enrolment" || request.lineType === "seats";
  if (!courseRow || (!courseRow.published && buysNew)) throw new Error("This course isn't available to buy.");
  const course = courseRow as Course;
  const config = await settings();
  const now = new Date();
  const months = request.months && request.months > 0 ? request.months : 1;
  // Learners whose access has already ended: each adds the lapsed extension admin fee.
  let lapsed: string[] = [];
  let quantity = 1;
  let unit = course.individual_price_cents;
  let organisationId: string | null = null;
  let description = course.title;
  const metadata: Order["metadata"] = {};

  switch (request.lineType) {
    case "enrolment": {
      await assertCanEnrol(user.id, null, course.id);
      description = `${course.title} (${plural(course.access_months, "month")} access)`;
      break;
    }
    case "seats": {
      assertOrgPermission(user, "buy_seats");
      if (!user.organisationId) throw new Error("Only an organisation admin can buy seats.");
      quantity = request.quantity ?? 1;
      if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Choose at least one seat.");
      if (quantity > MAX_SEATS_PER_ORDER) throw new Error(`Buy at most ${MAX_SEATS_PER_ORDER} seats at a time, or contact us for more.`);
      unit = course.seat_price_cents;
      organisationId = user.organisationId;
      description = `${course.title}: ${plural(quantity, "seat")}`;
      break;
    }
    case "individual_extension": {
      const enrolment = await ownIndividualEnrolment(user.id, request.enrolmentIds?.[0]);
      if (enrolment.course_id !== course.id) throw new Error("That enrolment is for a different course.");
      if (!canExtend(snapshot(enrolment, false))) throw new Error("This enrolment can't be extended.");
      if (accessLapsed(new Date(enrolment.access_ends_at), now)) lapsed = [enrolment.id];
      quantity = months;
      unit = course.extension_price_cents;
      metadata.enrolmentIds = [enrolment.id];
      metadata.months = months;
      description = `${course.title}: ${plural(months, "month")} more access`;
      break;
    }
    case "org_extension": {
      assertOrgPermission(user, "buy_seats");
      if (!user.organisationId) throw new Error("Only an organisation admin can extend learners.");
      const ids = [...new Set(request.enrolmentIds ?? [])];
      if (ids.length === 0) throw new Error("Choose at least one learner.");
      const { data: rows, error: rowsError } = await admin().from("enrolments").select("*").in("id", ids).eq("organisation_id", user.organisationId);
      if (rowsError) throw internal(rowsError);
      if (!rows || rows.length !== ids.length) throw new Error("One of those learners isn't in your organisation.");
      for (const row of rows as Enrolment[]) {
        if (row.course_id !== course.id) throw new Error("One of those learners is on a different course.");
        if (!canExtend(snapshot(row, false))) throw new Error("A refunded learner can't be extended.");
      }
      lapsed = (rows as Enrolment[]).filter((row) => accessLapsed(new Date(row.access_ends_at), now)).map((row) => row.id);
      quantity = ids.length * months;
      unit = course.extension_price_cents;
      organisationId = user.organisationId;
      metadata.enrolmentIds = ids;
      metadata.months = months;
      description = `${course.title}: ${plural(months, "month")} more access for ${plural(ids.length, "learner")}`;
      break;
    }
    case "hold_extension": {
      const action = request.holdAction ?? "extend";
      assertOrgPermission(user, "buy_seats");
      if (!user.organisationId) throw new Error(`Only an organisation admin can ${action} a seat hold.`);
      const pools = await extendablePools(user.organisationId, course.id, action);
      unit = action === "reinstate" ? config.hold_reinstatement_fee_cents : config.hold_extension_fee_cents;
      organisationId = user.organisationId;
      const holdMonths = config.hold_extension_months;
      Object.assign(metadata, {
        poolIds: pools.map((pool) => pool.id),
        months: holdMonths,
        unused: pools.reduce((sum, pool) => sum + pool.unused, 0),
        waiting: pools.reduce((sum, pool) => sum + pool.waiting, 0),
        ...(action === "reinstate" ? { reinstatement: true } : {}),
      });
      description = `${course.title}: seat hold ${action === "reinstate" ? "reinstatement" : "extension"}, ${plural(holdMonths, "month")}`;
      break;
    }
  }

  const lapsedFee = lapsed.length ? config.lapsed_extension_fee_cents : 0;
  if (lapsedFee) Object.assign(metadata, { lapsedEnrolmentIds: lapsed, lapsedFeeCents: lapsedFee });
  const type = ORDER_TYPE[request.lineType];
  return {
    course,
    title: course.title,
    href: `/courses/${course.slug}`,
    description,
    line: {
      organisation_id: organisationId,
      bill_to_organisation_id: billTo(user, request, organisationId),
      course_id: course.id,
      type,
      quantity,
      unit_amount_cents: unit,
      amount_cents: unit * quantity + lapsed.length * lapsedFee,
      refund_percent: course.refund_percent,
      access_months: type === "seat_purchase" || type === "individual_enrolment" ? course.access_months : null,
      metadata,
    },
  };
}

/**
 * A download, bought by and licensed to one person (who may have it invoiced to their
 * organisation, like a course enrolment). Refused while they own a copy; one that was refunded
 * can be bought again.
 */
async function priceDownload(user: AppUser, request: LineRequest): Promise<PricedLine> {
  if (!request.productId) throw new Error("Choose a download.");
  const { data: product, error } = await admin().from("products").select("id, kind, active, title, slug, price_cents").eq("id", request.productId).maybeSingle();
  if (error) throw internal(error);
  if (!product || product.kind !== "download" || !product.active || product.price_cents === null || !product.title) {
    throw new Error("This download isn't available to buy.");
  }
  const { data: owned, error: ownedError } = await admin()
    .from("entitlements")
    .select("id")
    .eq("user_id", user.id)
    .eq("product_id", product.id)
    .is("revoked_at", null)
    .maybeSingle();
  if (ownedError) throw internal(ownedError);
  if (owned) throw new Error("You already have this download. It's in your Library.");
  const unit = product.price_cents;
  return {
    course: null,
    title: product.title,
    href: product.slug ? `/resources/${product.slug}` : null,
    description: `${product.title} (PDF)`,
    line: {
      organisation_id: null,
      bill_to_organisation_id: billTo(user, request, null),
      course_id: null,
      product_id: product.id,
      type: ORDER_TYPE.download,
      quantity: 1,
      unit_amount_cents: unit,
      amount_cents: unit,
      // Refundable in full until first downloaded (refundableDownload in lib/download-rules.ts).
      refund_percent: 100,
      access_months: null,
      metadata: {},
    },
  };
}
