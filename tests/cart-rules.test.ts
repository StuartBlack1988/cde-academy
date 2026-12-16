import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  billToIssue,
  type Buyer,
  canChangeBillTo,
  cartParties,
  type CartLine,
  combineLine,
  defaultBillTo,
  guestLinesToAdd,
  heldLines,
  invoiceGroups,
  linesToPay,
  MAX_CART_LINES,
  MAX_SEATS_PER_ORDER,
  mayBillTo,
  PAYMENT_HOLD_MINUTES,
  readGuestCart,
  signGuestCart,
} from "../lib/cart-rules.ts";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const COURSE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const COURSE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const KEY = "test-key";

const orgAdmin: Buyer = { organisationId: ORG, canBuyForOrganisation: true };
const learner: Buyer = { organisationId: null, canBuyForOrganisation: false };
const memberWithoutBuying: Buyer = { organisationId: ORG, canBuyForOrganisation: false };

function line(overrides: Partial<CartLine> & Pick<CartLine, "lineType">): CartLine {
  return { productId: COURSE_A, organisationId: null, billToOrganisationId: null, quantity: 1, months: null, enrolmentIds: [], holdAction: null, ...overrides };
}
const seats = (quantity: number, productId = COURSE_A, id?: string) =>
  line({ id, lineType: "seats", productId, organisationId: ORG, billToOrganisationId: ORG, quantity });

describe("cart: adding lines", () => {
  it("adds seats for a course already in the cart to that line", () => {
    const combined = combineLine([seats(5, COURSE_A, "line-1")], seats(3));
    assert.equal(combined.id, "line-1");
    assert.equal(combined.quantity, 8);
  });

  it("keeps a seat line within the most seats per order", () => {
    assert.throws(() => combineLine([seats(MAX_SEATS_PER_ORDER - 1, COURSE_A, "line-1")], seats(2)), /at most/);
    assert.throws(() => combineLine([], seats(MAX_SEATS_PER_ORDER + 1)), /at most/);
  });

  it("puts a course in the cart once to enrol on", () => {
    const cart = [line({ id: "line-1", lineType: "enrolment" })];
    assert.throws(() => combineLine(cart, line({ lineType: "enrolment" })), /already in your cart/);
    assert.equal(combineLine(cart, line({ lineType: "enrolment", productId: COURSE_B })).id, undefined, "Another course is a new line");
  });

  it("replaces an extension of the same enrolment, keeping its invoiced-to choice", () => {
    const cart = [line({ id: "line-1", lineType: "individual_extension", enrolmentIds: ["e1"], months: 1, billToOrganisationId: null })];
    const again = combineLine(cart, line({ lineType: "individual_extension", enrolmentIds: ["e1"], months: 3, billToOrganisationId: ORG }));
    assert.equal(again.id, "line-1");
    assert.equal(again.months, 3);
    assert.equal(again.billToOrganisationId, null);
  });

  it("replaces a learner extension for the same learners on the same course, in any order", () => {
    const cart = [line({ id: "line-1", lineType: "org_extension", organisationId: ORG, billToOrganisationId: ORG, enrolmentIds: ["e1", "e2"], months: 1 })];
    const same = combineLine(cart, line({ lineType: "org_extension", organisationId: ORG, billToOrganisationId: ORG, enrolmentIds: ["e2", "e1"], months: 2 }));
    assert.equal(same.id, "line-1");
    const others = combineLine(cart, line({ lineType: "org_extension", organisationId: ORG, billToOrganisationId: ORG, enrolmentIds: ["e3"], months: 2 }));
    assert.equal(others.id, undefined);
  });

  it("keeps a seat hold extension and a reinstatement for one course as separate lines", () => {
    const hold = (holdAction: "extend" | "reinstate", id?: string) =>
      line({ id, lineType: "hold_extension", organisationId: ORG, billToOrganisationId: ORG, holdAction });
    const cart = [hold("extend", "line-1")];
    assert.equal(combineLine(cart, hold("reinstate")).id, undefined, "Reinstating is a line of its own");
    assert.equal(combineLine(cart, hold("extend")).id, "line-1", "Extending again is the same line");
  });

  it("holds at most MAX_CART_LINES lines, but a line that joins another still fits", () => {
    const full = Array.from({ length: MAX_CART_LINES }, (_, i) => line({ id: `line-${i}`, lineType: "enrolment", productId: `course-${i}` }));
    assert.throws(() => combineLine(full, line({ lineType: "enrolment", productId: COURSE_B })), /up to/);
    assert.equal(combineLine([...full.slice(1), seats(1, COURSE_A, "seats")], seats(1)).quantity, 2);
  });
});

describe("cart: payments in progress", () => {
  const now = new Date("2026-12-16T10:00:00Z");
  const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();

  it("holds a payment's lines until it's released or PAYMENT_HOLD_MINUTES pass", () => {
    const held = heldLines(
      [
        { checkoutId: "open", cartItemIds: ["a", "b"], startedAt: minutesAgo(5), releasedAt: null },
        { checkoutId: "released", cartItemIds: ["c"], startedAt: minutesAgo(5), releasedAt: minutesAgo(1) },
        { checkoutId: "old", cartItemIds: ["d"], startedAt: minutesAgo(PAYMENT_HOLD_MINUTES + 1), releasedAt: null },
      ],
      now,
    );
    assert.deepEqual([...held.keys()].sort(), ["a", "b"]);
    assert.equal(held.get("a")?.checkoutId, "open");
    assert.equal(held.get("a")?.until, new Date(now.getTime() + (PAYMENT_HOLD_MINUTES - 5) * 60_000).toISOString());
  });

  it("gives a line in two open payments to the newer", () => {
    const held = heldLines(
      [
        { checkoutId: "first", cartItemIds: ["a"], startedAt: minutesAgo(10), releasedAt: null },
        { checkoutId: "second", cartItemIds: ["a"], startedAt: minutesAgo(2), releasedAt: null },
      ],
      now,
    );
    assert.equal(held.get("a")?.checkoutId, "second");
  });
});

describe("cart: who each line is invoiced to", () => {
  it("always lets a personal line be invoiced to the person, but never moves an organisation line", () => {
    for (const buyer of [orgAdmin, learner, memberWithoutBuying]) {
      assert.equal(mayBillTo(buyer, { lineType: "enrolment" }, "personal"), true);
      assert.equal(mayBillTo(buyer, { lineType: "seats" }, "personal"), false);
    }
    assert.equal(mayBillTo(orgAdmin, { lineType: "enrolment" }, "organisation"), true);
    assert.equal(mayBillTo(memberWithoutBuying, { lineType: "enrolment" }, "organisation"), false);
  });

  it("invoices organisation lines to their organisation, always", () => {
    for (const lineType of ["seats", "org_extension", "hold_extension"] as const) {
      assert.equal(defaultBillTo(orgAdmin, { lineType, organisationId: ORG }), ORG);
      assert.equal(canChangeBillTo(orgAdmin, { lineType }), false);
    }
  });

  it("defaults a personal line to the organisation for an admin who buys for it, and lets them switch it", () => {
    assert.equal(defaultBillTo(orgAdmin, { lineType: "enrolment", organisationId: null }), ORG);
    assert.equal(canChangeBillTo(orgAdmin, { lineType: "individual_extension" }), true);
  });

  it("invoices everyone else's personal lines to themselves, with no choice", () => {
    for (const buyer of [learner, memberWithoutBuying]) {
      assert.equal(defaultBillTo(buyer, { lineType: "enrolment", organisationId: null }), null);
      assert.equal(canChangeBillTo(buyer, { lineType: "enrolment" }), false);
    }
  });

  it("flags lines the buyer may no longer invoice as stored", () => {
    const personalToOrg = { lineType: "enrolment" as const, organisationId: null, billToOrganisationId: ORG };
    assert.equal(billToIssue(orgAdmin, personalToOrg), null);
    assert.match(billToIssue(memberWithoutBuying, personalToOrg) ?? "", /invoiced to you/);
    assert.match(billToIssue({ organisationId: OTHER_ORG, canBuyForOrganisation: true }, personalToOrg) ?? "", /invoiced to you/);
    assert.equal(billToIssue(learner, { lineType: "enrolment", organisationId: null, billToOrganisationId: null }), null);

    const seatLine = { lineType: "seats" as const, organisationId: ORG, billToOrganisationId: ORG };
    assert.equal(billToIssue(orgAdmin, seatLine), null);
    assert.match(billToIssue(memberWithoutBuying, seatLine) ?? "", /no longer buy/);
    assert.match(billToIssue(orgAdmin, { ...seatLine, billToOrganisationId: null }) ?? "", /its organisation/);
  });
});

describe("cart: paying", () => {
  const mixed = [
    { ...seats(2), amountCents: 18000 },
    { ...line({ lineType: "enrolment", productId: COURSE_B, billToOrganisationId: ORG }), amountCents: 10000 },
    { ...line({ lineType: "enrolment", productId: COURSE_A }), amountCents: 10000 },
  ];

  it("shows the separate payments choice only when the cart has lines for both capacities", () => {
    assert.deepEqual(cartParties(mixed), { organisation: true, personal: true, both: true });
    assert.equal(cartParties(mixed.slice(0, 2)).both, false);
  });

  it("with separate payments, pays only the chosen capacity's lines", () => {
    assert.equal(linesToPay(mixed, { separate: true, capacity: "organisation" }).length, 2);
    assert.deepEqual(linesToPay(mixed, { separate: true, capacity: "personal" }), [mixed[2]]);
  });

  it("without separate payments, or with one capacity in the cart, pays everything", () => {
    assert.equal(linesToPay(mixed, { separate: false, capacity: "personal" }).length, 3);
    assert.equal(linesToPay(mixed.slice(0, 2), { separate: true, capacity: "personal" }).length, 2, "The capacity choice isn't shown, so it doesn't apply");
    assert.throws(() => linesToPay([], { separate: true, capacity: "personal" }), /empty/);
  });

  it("makes one invoice per party, the organisation's first, with totals", () => {
    const groups = invoiceGroups(mixed);
    assert.deepEqual(
      groups.map((group) => [group.billToOrganisationId, group.lines.length, group.totalCents]),
      [
        [ORG, 2, 28000],
        [null, 1, 10000],
      ],
    );
  });
});

describe("cart: signed-out visitors", () => {
  it("round-trips the guest cart cookie and refuses one that was edited or signed with another key", () => {
    const cookie = signGuestCart([COURSE_A, COURSE_B, COURSE_A], KEY);
    assert.deepEqual(readGuestCart(cookie, KEY), [COURSE_A, COURSE_B]);
    assert.deepEqual(readGuestCart(cookie, "other-key"), []);
    const [payload, sig] = cookie.split(".");
    const edited = Buffer.from(JSON.stringify([COURSE_B])).toString("base64url");
    assert.deepEqual(readGuestCart(`${edited}.${sig}`, KEY), []);
    assert.deepEqual(readGuestCart(`${payload}.${sig}.x`, KEY), []);
    assert.deepEqual(readGuestCart(undefined, KEY), []);
    assert.deepEqual(readGuestCart("not a cookie", KEY), []);
  });

  it("keeps only real ids, and no more than a cart holds", () => {
    assert.deepEqual(readGuestCart(signGuestCart(["'; drop table", COURSE_A], KEY), KEY), [COURSE_A]);
    const many = Array.from({ length: MAX_CART_LINES + 5 }, (_, i) => `${String(i).padStart(8, "0")}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`);
    assert.equal(readGuestCart(signGuestCart(many, KEY), KEY).length, MAX_CART_LINES);
  });

  it("adds a guest's courses to their cart on sign-in, skipping ones already there and keeping within the limit", () => {
    const stored = [line({ lineType: "enrolment", productId: COURSE_A }), seats(2, COURSE_B)];
    assert.deepEqual(guestLinesToAdd(stored, [COURSE_A, COURSE_B, COURSE_B]), [COURSE_B], "Seats for a course don't stop enrolling on it");
    const nearlyFull = Array.from({ length: MAX_CART_LINES - 1 }, (_, i) => line({ lineType: "enrolment", productId: `course-${i}` }));
    assert.deepEqual(guestLinesToAdd(nearlyFull, [COURSE_A, COURSE_B]), [COURSE_A]);
  });
});

describe("cart: downloads", () => {
  const PDF_A = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const PDF_B = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const download = (productId: string, id?: string) => line({ id, lineType: "download", productId });

  it("holds a download once", () => {
    const cart = [download(PDF_A, "line-1")];
    assert.throws(() => combineLine(cart, download(PDF_A)), /already in your cart/);
    assert.equal(combineLine(cart, download(PDF_B)).id, undefined, "A different download is a new line");
    assert.equal(combineLine([line({ lineType: "enrolment", productId: PDF_A })], download(PDF_A)).id, undefined);
  });

  it("is a personal line: the buyer's own, or their organisation's when they buy for it", () => {
    assert.equal(defaultBillTo(learner, download(PDF_A)), null);
    assert.equal(defaultBillTo(orgAdmin, download(PDF_A)), ORG);
    assert.equal(canChangeBillTo(orgAdmin, download(PDF_A)), true);
    assert.equal(canChangeBillTo(memberWithoutBuying, download(PDF_A)), false);
    assert.equal(mayBillTo(learner, download(PDF_A), "personal"), true);
    assert.equal(mayBillTo(learner, download(PDF_A), "organisation"), false);
  });

  it("joins a signed-out visitor's downloads to the cart, skipping ones already there", () => {
    const stored = [download(PDF_A), line({ lineType: "enrolment", productId: COURSE_A })];
    assert.deepEqual(guestLinesToAdd(stored, [PDF_A, PDF_B, COURSE_A, COURSE_B]), [PDF_B, COURSE_B]);
  });
});
