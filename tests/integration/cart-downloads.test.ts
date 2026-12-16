// Downloads in the cart against the local database: pricing, the owned-copy check, guest carts
// and checkout. Nothing here calls an outside service. Like orders.test.ts it refuses any
// database that isn't on this machine and deletes every row it makes.
import assert from "node:assert/strict";
import { after, describe, test } from "node:test";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(supabaseUrl);
const reachable = local && (await fetch(`${supabaseUrl}/auth/v1/health`).then((r) => r.ok, () => false));
const skip = !local
  ? "NEXT_PUBLIC_SUPABASE_URL is not a local Supabase; these tests only run against one"
  : !reachable
    ? "the local Supabase stack is not running (npx supabase start)"
    : false;
process.env.PAYFAST_MERCHANT_ID = "10000100";
process.env.PAYFAST_PASSPHRASE = "it-passphrase";
delete process.env.PAYFAST_PROCESS_URL;

const realFetch = globalThis.fetch;
globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return realFetch(input, init);
  throw new Error(`Unexpected request in a test: ${url}`);
};

const { admin } = await import("../../lib/db.ts");
const { createProfile, loadUser } = await import("../../lib/accounts.ts");
const { priceLine } = await import("../../lib/commerce/pricing.ts");
const { startCheckout } = await import("../../lib/commerce/shared.ts");
const cart = await import("../../lib/commerce/cart.ts");
type AppUser = import("../../lib/accounts.ts").AppUser;

const run = Math.random().toString(36).slice(2, 8);
const made = { users: [] as string[], products: [] as string[], courses: [] as string[], checkouts: [] as string[], organisations: [] as string[] };

async function check<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

async function makePerson(): Promise<AppUser> {
  const email = `it-dl-${run}-${made.users.length}@example.test`;
  const { data, error } = await admin().auth.admin.createUser({ email, password: `Pw-${run}-${Math.random()}`, email_confirm: true });
  if (error || !data.user) throw new Error(error?.message ?? "No user");
  made.users.push(data.user.id);
  await createProfile(data.user.id, { username: `it_dl_${run}_${made.users.length}`, name: "Test Buyer", email, emailConfirmed: true }, ["student"]);
  return (await loadUser(data.user.id))!;
}

async function makeDownload(overrides: { active?: boolean; priceCents?: number } = {}): Promise<{ id: string; title: string; slug: string }> {
  const n = made.products.length;
  const row = await check(
    admin()
      .from("products")
      .insert({
        kind: "download",
        slug: `it-dl-${run}-${n}`,
        title: `Test guide ${n}`,
        price_cents: overrides.priceCents ?? 25000,
        // A download needs its file before it can be on sale.
        file_path: `originals/it-${run}-${n}.pdf`,
        page_count: 4,
        active: overrides.active ?? true,
      })
      .select("id, title, slug")
      .single(),
  );
  made.products.push(row.id);
  return { id: row.id, title: row.title!, slug: row.slug! };
}

async function makeCourse(): Promise<string> {
  const row = await check(
    admin()
      .from("courses")
      .insert({
        slug: `it-dl-${run}-${made.courses.length}`,
        title: "Integration test course",
        individual_price_cents: 10000,
        seat_price_cents: 9000,
        extension_price_cents: 5000,
        access_months: 3,
        talentlms_course_id: "42",
        published: true,
      })
      .select("id")
      .single(),
  );
  made.courses.push(row.id);
  return row.id;
}

/** Gives the person a copy, as provisioning will: a paid order and its entitlement. */
async function own(user: AppUser, productId: string): Promise<string> {
  const priced = await priceLine(user, { lineType: "download", productId });
  const result = await startCheckout(user.id, [priced.line], { paid: true });
  made.checkouts.push(result.checkoutId);
  const row = await check(
    admin().from("entitlements").insert({ user_id: user.id, product_id: productId, order_id: result.orders[0].id }).select("id").single(),
  );
  return row.id;
}

describe("downloads in the cart", { skip }, () => {
  after(async () => {
    await admin().from("entitlements").delete().in("user_id", made.users);
    await admin().from("cart_items").delete().in("user_id", made.users);
    await admin().from("checkouts").delete().in("id", made.checkouts);
    await admin().from("products").delete().in("id", made.products);
    await admin().from("courses").delete().in("id", made.courses);
    await admin().from("organisations").delete().in("id", made.organisations);
    for (const id of made.users) {
      await admin().from("user_roles").delete().eq("user_id", id);
      await admin().from("profiles").delete().eq("id", id);
      await admin().auth.admin.deleteUser(id);
    }
    globalThis.fetch = realFetch;
  });

  test("a download is priced, held once, and paid for with a course as one order each", async () => {
    const buyer = await makePerson();
    const guide = await makeDownload();
    const course = await makeCourse();
    await cart.addToCart(buyer, { lineType: "download", productId: guide.id });
    await assert.rejects(cart.addToCart(buyer, { lineType: "download", productId: guide.id }), /already in your cart/);
    await cart.addToCart(buyer, { lineType: "enrolment", courseId: course });

    const view = await cart.cartView(buyer, undefined);
    const line = view.lines.find((each) => each.lineType === "download")!;
    assert.deepEqual(
      { title: line.title, href: line.href, detail: line.detail, amount: line.amountCents, issue: line.issue, capacity: line.capacity },
      { title: guide.title, href: `/resources/${guide.slug}`, detail: "PDF", amount: 25000, issue: null, capacity: "personal" },
    );
    assert.equal(view.totals.totalCents, 35000);

    const result = await cart.checkoutCart(buyer, { separate: true, capacity: "personal" }, "http://localhost:3000");
    assert.equal(result.free, false);
    const checkoutId = (result as { fields: Record<string, string> }).fields.m_payment_id;
    made.checkouts.push(checkoutId);
    const orders = await check(admin().from("orders").select("type, course_id, product_id, amount_cents").eq("checkout_id", checkoutId).order("type"));
    const download = orders.find((order) => order.type === "download_purchase")!;
    assert.deepEqual(download, { type: "download_purchase", course_id: null, product_id: guide.id, amount_cents: 25000 });
    assert.equal(orders.length, 2);
    const invoices = await check(admin().from("checkout_invoices").select("bill_to_organisation_id, amount_cents").eq("checkout_id", checkoutId));
    assert.deepEqual(invoices, [{ bill_to_organisation_id: null, amount_cents: 35000 }], "One invoice to the buyer for both");
  });

  test("a download someone owns can't be bought again, until it's refunded", async () => {
    const buyer = await makePerson();
    const guide = await makeDownload();
    await cart.addToCart(buyer, { lineType: "download", productId: guide.id });
    const entitlement = await own(buyer, guide.id);

    await assert.rejects(priceLine(buyer, { lineType: "download", productId: guide.id }), /already have this download/);
    const [line] = (await cart.cartView(buyer, undefined)).lines;
    assert.match(line.issue ?? "", /already have this download/, "A copy owned since it was added shows why it can't be paid for");
    await assert.rejects(cart.checkoutCart(buyer, { separate: true, capacity: "personal" }, "http://localhost:3000"), new RegExp(`${guide.title}: You already have`));

    await check(admin().from("entitlements").update({ revoked_at: new Date().toISOString(), revoke_reason: "refunded" }).eq("id", entitlement));
    assert.equal((await priceLine(buyer, { lineType: "download", productId: guide.id })).line.amount_cents, 25000);
  });

  test("a download that's off sale, or a course product, isn't sold as a download", async () => {
    const buyer = await makePerson();
    const hidden = await makeDownload({ active: false });
    await assert.rejects(cart.addToCart(buyer, { lineType: "download", productId: hidden.id }), /isn't available to buy/);
    const course = await makeCourse();
    const courseProduct = await check(admin().from("products").select("id").eq("course_id", course).single());
    await assert.rejects(cart.addToCart(buyer, { lineType: "download", productId: courseProduct.id }), /isn't available to buy/);
    await assert.rejects(cart.addToCart(buyer, { lineType: "download" }), /Choose a download/);
  });

  test("an organisation admin's download is invoiced to the organisation unless they choose themselves", async () => {
    const person = await makePerson();
    const org = await check(admin().from("organisations").insert({ name: `IT downloads ${run}` }).select("id").single());
    made.organisations.push(org.id);
    const buyer: AppUser = { ...person, roles: [...person.roles, "client"], organisationId: org.id, orgPermissions: ["buy_seats"] };
    const guide = await makeDownload();
    await cart.addToCart(buyer, { lineType: "download", productId: guide.id });
    let [line] = (await cart.cartView(buyer, undefined)).lines;
    assert.deepEqual({ to: line.billToOrganisationId, canChange: line.canChangeBillTo }, { to: org.id, canChange: true });
    await cart.updateCartLine(buyer, line.id, { billTo: "personal" });
    [line] = (await cart.cartView(buyer, undefined)).lines;
    assert.equal(line.billToOrganisationId, null);
  });

  test("a signed-out visitor's downloads are shown and join their cart when they sign in", async () => {
    const guide = await makeDownload({ priceCents: 0 });
    const gone = await makeDownload({ active: false });
    const course = await makeCourse();
    const courseProduct = await check(admin().from("products").select("id").eq("course_id", course).single());
    const cookie = cart.guestCartCookie([guide.id, gone.id, courseProduct.id]);

    const guest = await cart.cartView(null, cookie);
    assert.deepEqual(
      guest.lines.map((line) => [line.lineType, line.title, line.amountCents, line.issue]),
      [
        ["download", guide.title, 0, null],
        ["download", gone.title, null, "This is no longer available. Remove it."],
        ["enrolment", "Integration test course", 10000, null],
      ],
    );
    assert.throws(() => cart.addToGuestCart([guide.id], guide.id), /already in your cart/);

    const buyer = await makePerson();
    await cart.mergeGuestCart(buyer, cookie);
    const stored = await check(admin().from("cart_items").select("line_type, product_id").eq("user_id", buyer.id));
    assert.deepEqual(
      stored.map((row) => `${row.line_type}:${row.product_id}`).sort(),
      [`download:${guide.id}`, `download:${gone.id}`, `enrolment:${courseProduct.id}`].sort(),
    );
  });
});
