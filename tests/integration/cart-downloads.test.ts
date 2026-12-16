// Downloads against the local database and Storage: pricing, the owned-copy check, guest carts,
// checkout, then setting up a bought copy (entitlement and watermarked file), its invoice line
// and the receipt. Xero and email are faked at fetch. Like orders.test.ts it refuses any
// database that isn't on this machine, deletes every row and file it makes, and puts the Xero
// connection back as it was. The integration files run one at a time (package.json), as both
// use the worker lock and the Xero connection.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";
import { PDFDocument } from "pdf-lib";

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
process.env.XERO_CLIENT_ID = "test";
process.env.XERO_CLIENT_SECRET = "test";
process.env.XERO_SALES_ACCOUNT_CODE = "200";
process.env.XERO_DOWNLOADS_ACCOUNT_CODE = "210";
delete process.env.RESEND_API_KEY;

/** The invoices posted to Xero. */
const invoicesPosted: { LineItems: { Description: string; AccountCode: string; UnitAmount: number }[] }[] = [];
let nextId = 5000;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const realFetch = globalThis.fetch;
globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return realFetch(input, init);
  const method = init?.method ?? "GET";
  if (url.hostname === "identity.xero.com") return json({ access_token: `access-${nextId++}`, refresh_token: `refresh-${nextId++}`, expires_in: 1800 });
  if (url.hostname === "api.xero.com") {
    const path = url.pathname.replace("/api.xro/2.0", "");
    if (path === "/Contacts") return method === "GET" ? json({ Contacts: [] }) : json({ Contacts: [{ ContactID: `contact-${nextId++}` }] });
    if (path === "/Invoices" && method === "GET") return json({ Invoices: [] });
    if (path === "/Invoices") {
      invoicesPosted.push(...JSON.parse(String(init?.body)).Invoices);
      return json({ Invoices: [{ InvoiceID: `invoice-${nextId++}`, Total: 100, AmountDue: 100 }] });
    }
    if (path === "/Payments") return json({ Payments: [{}] });
    if (/^\/Invoices\/[^/]+\/Email$/.test(path)) return new Response(null, { status: 204 });
    if (/^\/Invoices\/[^/]+$/.test(path)) return new Response("%PDF", { status: 200 });
  }
  throw new Error(`Unexpected request in a test: ${method} ${url}`);
};

// Emails are only logged without a Resend key: kept here for the tests to read.
const mails: string[] = [];
const info = console.info;
console.info = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].startsWith("[mail:dev]")) mails.push(args.map(String).join(" "));
  else info(...args);
};

const { admin } = await import("../../lib/db.ts");
const { createProfile, loadUser } = await import("../../lib/accounts.ts");
const { priceLine } = await import("../../lib/commerce/pricing.ts");
const { startCheckout } = await import("../../lib/commerce/shared.ts");
const cart = await import("../../lib/commerce/cart.ts");
const { publishedResource, publishedResources } = await import("../../lib/commerce/resources.ts");
const { deleteRevokedCopies, downloadLink, libraryFor } = await import("../../lib/commerce/library.ts");
const { recordManualRefund } = await import("../../lib/commerce/reconcile.ts");
const { finishUpload } = await import("../../lib/commerce/downloads.ts");
const { adminHome } = await import("../../lib/commerce/admin.ts");
const { deleteAccount } = await import("../../lib/profile.ts");
const { personalDataExport } = await import("../../lib/subject-access.ts");
const { DOWNLOAD_SOFT_LIMIT } = await import("../../lib/download-rules.ts");
const { TERMS_VERSION } = await import("../../lib/legal.ts");
const { processInvoice, processOrder } = await import("../../lib/commerce/worker.ts");
const { sendCheckoutReceipt } = await import("../../lib/commerce/invoicing.ts");
const { orderNumber } = await import("../../lib/commerce/checkout.ts");
const { encryptString } = await import("../../lib/crypto.ts");
const { PdfDocument } = await import("../../lib/pdf.ts");
const { paths, PRIVATE_BUCKET } = await import("../../lib/download-rules.ts");
const { MAX_ATTEMPTS } = await import("../../lib/retry.ts");
type AppUser = import("../../lib/accounts.ts").AppUser;
type Order = import("../../lib/commerce/shared.ts").Order;

const run = Math.random().toString(36).slice(2, 8);
const made = { users: [] as string[], products: [] as string[], courses: [] as string[], checkouts: [] as string[], organisations: [] as string[], files: [] as string[] };
let savedXero: Record<string, unknown> | null = null;
let savedClearingAccount: string | null = null;
let heldWorkerLock = false;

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

/** A download whose original PDF is in Storage (2 pages). */
async function makeDownloadWithFile(): Promise<{ id: string; title: string; slug: string }> {
  const product = await makeDownload();
  const pdf = new PdfDocument();
  pdf.text(72, 72, "Carb counting, page 1", { size: 14 });
  pdf.addPage();
  pdf.text(72, 72, "Carb counting, page 2", { size: 14 });
  const original = paths.original(product.id, crypto.randomUUID());
  await check(admin().storage.from(PRIVATE_BUCKET).upload(original, pdf.toBytes("Carb counting"), { contentType: "application/pdf", upsert: true }));
  made.files.push(original);
  await check(admin().from("products").update({ file_path: original }).eq("id", product.id));
  return product;
}

/** A paid checkout for the download, as the ITN leaves it. */
async function paidDownload(user: AppUser, productId: string): Promise<Order> {
  const priced = await priceLine(user, { lineType: "download", productId });
  const result = await startCheckout(user.id, [priced.line], { paid: true });
  made.checkouts.push(result.checkoutId);
  return result.orders[0] as Order;
}

const reloadOrder = async (id: string) => (await check(admin().from("orders").select("*").eq("id", id).single())) as Order;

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
  before(async () => {
    // processOrder renews the worker's lease, so hold the lock: a dev server's worker then waits.
    for (let tries = 0; tries < 30 && !heldWorkerLock; tries++) {
      heldWorkerLock = Boolean(await check(admin().rpc("queue_try_lock", { p_seconds: 300 })));
      if (!heldWorkerLock) await new Promise((resolve) => setTimeout(resolve, 2000));
    }
    assert.ok(heldWorkerLock, "The worker lock stayed taken for a minute");
    savedXero = await check(admin().from("xero_connections").select("*").eq("id", 1).maybeSingle());
    const settings = await check(admin().from("platform_settings").select("xero_clearing_account_code").eq("id", 1).single());
    savedClearingAccount = settings.xero_clearing_account_code;
    await check(admin().from("platform_settings").update({ xero_clearing_account_code: "1100" }).eq("id", 1));
    await check(
      admin()
        .from("xero_connections")
        .upsert({ id: 1, refresh_token_ciphertext: encryptString("refresh-start"), tenant_id: "tenant", pays_tax: false, access_token_ciphertext: null, access_expires_at: null, refresh_locked_until: null }),
    );
  });

  beforeEach(() => {
    invoicesPosted.length = 0;
    mails.length = 0;
  });

  after(async () => {
    const { data: copies } = await admin().from("entitlements").select("licensed_path").in("user_id", made.users);
    const files = [...made.files, ...(copies ?? []).map((row) => row.licensed_path).filter((path): path is string => Boolean(path))];
    if (files.length) await admin().storage.from(PRIVATE_BUCKET).remove(files);
    const { data: ourOrders } = await admin().from("orders").select("id").in("checkout_id", made.checkouts.length ? made.checkouts : ["00000000-0000-0000-0000-000000000000"]);
    if (ourOrders?.length) await admin().from("order_refunds").delete().in("order_id", ourOrders.map((row) => row.id));
    await admin().from("audit_log").delete().in("actor_id", made.users);
    await admin().from("entitlements").delete().in("user_id", made.users);
    // A course bought alongside (its setup may have failed) leaves an enrolment on its order.
    await admin().from("enrolments").delete().in("user_id", made.users);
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
    if (savedXero) await admin().from("xero_connections").upsert(savedXero);
    else await admin().from("xero_connections").delete().eq("id", 1);
    await admin().from("platform_settings").update({ xero_clearing_account_code: savedClearingAccount }).eq("id", 1);
    if (heldWorkerLock) await admin().rpc("queue_unlock", { p_force: true });
    globalThis.fetch = realFetch;
    console.info = info;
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

    await assert.rejects(
      cart.checkoutCart(buyer, { separate: true, capacity: "personal" }, "http://localhost:3000"),
      /accept the Digital content licence/,
      "A payment with a download needs the licence ticked",
    );
    assert.equal((await check(admin().from("checkouts").select("id").eq("payer_user_id", buyer.id))).length, 0, "Nothing was started");
    const result = await cart.checkoutCart(buyer, { separate: true, capacity: "personal", licence: true }, "http://localhost:3000");
    assert.equal(result.free, false);
    const checkoutId = (result as { fields: Record<string, string> }).fields.m_payment_id;
    made.checkouts.push(checkoutId);
    const started = await check(admin().from("checkouts").select("licence_version, licence_accepted_at").eq("id", checkoutId).single());
    assert.equal(started.licence_version, TERMS_VERSION, "The licence accepted is recorded with the payment");
    assert.ok(started.licence_accepted_at);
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

  test("the Resources pages show what's on sale; an owner sees it clear and in their Library", async () => {
    const owner = await makePerson();
    const stranger = await makePerson();
    const guide = await makeDownload();
    // The clear previews, in the private bucket; any bytes will do for signing links to them.
    for (const page of [1, 2]) {
      const path = paths.clearPreview(guide.id, page);
      await check(admin().storage.from(PRIVATE_BUCKET).upload(path, new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), { contentType: "image/jpeg", upsert: true }));
      made.files.push(path);
    }
    await check(admin().from("products").update({ preview_count: 2 }).eq("id", guide.id));
    const hidden = await makeDownload({ active: false });
    await own(owner, guide.id);

    const listed = (await publishedResources(null)).flatMap((category) => category.downloads);
    assert.ok(listed.some((each) => each.id === guide.id), "On sale, so listed");
    assert.ok(!listed.some((each) => each.id === hidden.id), "Off sale, so not listed");
    assert.equal(await publishedResource(hidden.slug, null), null);

    const seen = (await publishedResource(guide.slug, stranger))!;
    assert.equal(seen.owned, false);
    assert.equal(seen.pages, 4);
    assert.equal(seen.previews.length, 2);
    for (const preview of seen.previews) assert.match(preview, /\/object\/public\/download-previews\//, "Strangers see the blurred, public previews");
    assert.match(seen.image ?? "", new RegExp(`${guide.id}/1\\.jpg`), "No cover, so the first blurred page");

    const mine = (await publishedResource(guide.slug, owner))!;
    assert.equal(mine.owned, true);
    for (const preview of mine.previews) assert.match(preview, /\/object\/sign\/downloads\/previews\//, "The owner sees the clear previews, signed");
    assert.ok((await publishedResources(owner)).flatMap((category) => category.downloads).find((each) => each.id === guide.id)?.owned);

    await check(admin().from("entitlements").update({ revoked_at: new Date().toISOString(), revoke_reason: "refunded" }).eq("user_id", owner.id));
    assert.equal((await publishedResource(guide.slug, owner))!.owned, false, "A refunded copy is no longer theirs");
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

  test("a paid download is set up: the buyer's entitlement and their own watermarked copy", async () => {
    const buyer = await makePerson();
    const guide = await makeDownloadWithFile();
    const order = await paidDownload(buyer, guide.id);
    assert.equal(await processOrder(order, new Date()), true);
    const done = await reloadOrder(order.id);
    assert.equal(done.provision_status, "complete", done.provision_error ?? "");

    const entitlement = await check(admin().from("entitlements").select("*").eq("order_id", order.id).single());
    assert.equal(entitlement.user_id, buyer.id);
    assert.equal(entitlement.licensed_path, paths.licensed(buyer.id, entitlement.id));
    assert.ok(entitlement.licensed_at);
    const { data: file } = await admin().storage.from(PRIVATE_BUCKET).download(entitlement.licensed_path!);
    const copy = await PDFDocument.load(new Uint8Array(await file!.arrayBuffer()));
    assert.equal(copy.getPageCount(), 2);
    const number = orderNumber(order.checkout_id);
    assert.match(copy.getSubject() ?? "", new RegExp(`^Licensed to Test Buyer · it-dl-${run}-\\d+@example\\.test · Order ${number} · `));
    assert.equal(copy.getKeywords(), `Order ${number} Licensed to Test Buyer`);

    assert.equal(await processOrder(done, new Date()), false, "Nothing is left to do");
    await assert.rejects(priceLine(buyer, { lineType: "download", productId: guide.id }), /already have this download/);
  });

  test("a download whose file is missing is retried, then set up once the file is there", async () => {
    const buyer = await makePerson();
    const guide = await makeDownloadWithFile();
    const { file_path: original } = await check(admin().from("products").select("file_path").eq("id", guide.id).single());
    await admin().storage.from(PRIVATE_BUCKET).remove([original!]);
    const order = await paidDownload(buyer, guide.id);
    await processOrder(order, new Date());
    const failed = await reloadOrder(order.id);
    assert.equal(failed.provision_status, "failed");
    assert.equal(failed.provision_failures, 1);
    assert.ok(failed.provision_retry_at, "A retry is scheduled");
    const entitlement = await check(admin().from("entitlements").select("licensed_at").eq("order_id", order.id).single());
    assert.equal(entitlement.licensed_at, null, "The entitlement waits for its copy");

    const pdf = new PdfDocument();
    pdf.text(72, 72, "Back again", { size: 14 });
    await check(admin().storage.from(PRIVATE_BUCKET).upload(original!, pdf.toBytes("Back"), { contentType: "application/pdf", upsert: true }));
    await processOrder(failed, new Date(new Date(failed.provision_retry_at!).getTime() + 1000));
    assert.equal((await reloadOrder(order.id)).provision_status, "complete");
    assert.equal((await check(admin().from("entitlements").select("id").eq("user_id", buyer.id))).length, 1, "Still one entitlement");
  });

  test("a second payment for a download someone already has stops at once and tells the admins", async () => {
    const buyer = await makePerson();
    // Someone for the notice to go to (the local database may have no admin).
    const admin_ = await makePerson();
    await check(admin().from("user_roles").insert({ user_id: admin_.id, role: "admin" }));
    const guide = await makeDownloadWithFile();
    const [first, second] = [await paidDownload(buyer, guide.id), await paidDownload(buyer, guide.id)];
    await processOrder(first, new Date());
    await processOrder(second, new Date());
    const duplicate = await reloadOrder(second.id);
    assert.equal(duplicate.provision_status, "failed");
    assert.match(duplicate.provision_error ?? "", /already had this download/);
    assert.equal(duplicate.provision_failures, MAX_ATTEMPTS, "Not retried");
    assert.equal(duplicate.duplicate_of_enrolment, null);
    assert.ok(mails.some((mail) => mail.includes("Payment for something the person already has")), "The admins are told");
  });

  test("a download is invoiced to its own Xero account, and the receipt points to the Library", async () => {
    const buyer = await makePerson();
    const guide = await makeDownloadWithFile();
    const course = await makeCourse();
    const coursePriced = await priceLine(buyer, { lineType: "enrolment", courseId: course });
    const downloadPriced = await priceLine(buyer, { lineType: "download", productId: guide.id });
    const result = await startCheckout(buyer.id, [coursePriced.line, downloadPriced.line], { paid: true });
    made.checkouts.push(result.checkoutId);
    const invoice = await check(admin().from("checkout_invoices").select("*").eq("checkout_id", result.checkoutId).single());
    await processInvoice(invoice as never, new Date());
    const invoiced = await check(admin().from("checkout_invoices").select("invoice_status, invoice_error").eq("id", invoice.id).single());
    assert.equal(invoiced.invoice_status, "complete", invoiced.invoice_error ?? "");
    assert.deepEqual(
      invoicesPosted[0].LineItems.map((line) => [line.Description, line.AccountCode]).sort(),
      [
        ["Integration test course (individual enrolment)", "200"],
        [`${guide.title} (PDF download)`, "210"],
      ],
    );
    assert.equal(await sendCheckoutReceipt(result.checkoutId), true);
    const receipt = mails.find((mail) => mail.includes("Payment received"));
    assert.ok(receipt, "A receipt was sent");
    assert.ok(receipt.includes(`${guide.title} (PDF download)`), "It names the download");
    assert.ok(receipt.includes("/library"), "It links to the Library");
  });
  test("the Library hands the owner a short link to their own copy, and counts each download", async () => {
    const buyer = await makePerson();
    const stranger = await makePerson();
    const guide = await makeDownloadWithFile();
    const order = await paidDownload(buyer, guide.id);
    await processOrder(order, new Date());
    const entitlement = await check(admin().from("entitlements").select("*").eq("order_id", order.id).single());

    const [item] = await libraryFor(buyer);
    assert.equal(item.id, entitlement.id);
    assert.equal(item.ready, true);
    assert.equal(item.orderNumber, orderNumber(order.checkout_id));
    assert.deepEqual(await libraryFor(stranger), []);

    const url = await downloadLink(buyer, entitlement.id, "203.0.113.9");
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-disposition") ?? "", new RegExp(`${guide.slug}\\.pdf`));
    const { data: stored } = await admin().storage.from(PRIVATE_BUCKET).download(entitlement.licensed_path!);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(await stored!.arrayBuffer()), "Their own stamped copy, never the original");

    let row = await check(admin().from("entitlements").select("download_count, first_downloaded_at").eq("id", entitlement.id).single());
    assert.equal(row.download_count, 1);
    const first = row.first_downloaded_at;
    assert.ok(first, "The first download is recorded: it ends the right to a refund");
    const [event] = await check(admin().from("download_events").select("ip_hash").eq("entitlement_id", entitlement.id));
    assert.ok(event.ip_hash && !event.ip_hash.includes("203.0.113.9"), "Only a hash of the address is kept");

    await downloadLink(buyer, entitlement.id, "203.0.113.9");
    row = await check(admin().from("entitlements").select("download_count, first_downloaded_at").eq("id", entitlement.id).single());
    assert.equal(row.download_count, 2);
    assert.equal(row.first_downloaded_at, first, "The first download stays the first");

    await assert.rejects(downloadLink(stranger, entitlement.id, "203.0.113.10"), /isn't in your Library/);

    // A copy that has gone missing is made again.
    await check(admin().storage.from(PRIVATE_BUCKET).remove([entitlement.licensed_path!]));
    assert.equal((await fetch(await downloadLink(buyer, entitlement.id, "203.0.113.9"))).status, 200);

    await check(admin().from("entitlements").update({ revoked_at: new Date().toISOString(), revoke_reason: "refunded" }).eq("id", entitlement.id));
    await assert.rejects(downloadLink(buyer, entitlement.id, "203.0.113.9"), /refunded/);
    assert.deepEqual(await libraryFor(buyer), [], "A refunded download leaves the Library");
  });

  test("a copy downloaded many times tells the admins once, and is never blocked", async () => {
    const buyer = await makePerson();
    const admin_ = await makePerson();
    await check(admin().from("user_roles").insert({ user_id: admin_.id, role: "admin" }));
    const guide = await makeDownloadWithFile();
    const order = await paidDownload(buyer, guide.id);
    await processOrder(order, new Date());
    const entitlement = await check(admin().from("entitlements").select("id").eq("order_id", order.id).single());
    await check(admin().from("download_events").insert(Array.from({ length: DOWNLOAD_SOFT_LIMIT - 1 }, () => ({ entitlement_id: entitlement.id }))));

    await downloadLink(buyer, entitlement.id, "203.0.113.9");
    const told = () => mails.filter((mail) => mail.includes("A download has been downloaded many times")).length;
    assert.ok(told() >= 1, "The admins are told at the limit");
    const afterFirst = told();
    const row = await check(admin().from("entitlements").select("download_count, limit_notified_at").eq("id", entitlement.id).single());
    assert.equal(row.download_count, DOWNLOAD_SOFT_LIMIT);
    assert.ok(row.limit_notified_at);

    assert.ok(await downloadLink(buyer, entitlement.id, "203.0.113.9"), "Past the limit still works");
    assert.equal(told(), afterFirst, "Told once");
  });
  test("an admin's refund with End access revokes the download and deletes the copy", async () => {
    const buyer = await makePerson();
    const staff = await makePerson();
    await check(admin().from("user_roles").insert({ user_id: staff.id, role: "admin" }));
    const actor = (await loadUser(staff.id))!;
    const guide = await makeDownloadWithFile();
    const order = await paidDownload(buyer, guide.id);
    await processOrder(order, new Date());
    const entitlement = await check(admin().from("entitlements").select("*").eq("order_id", order.id).single());
    await downloadLink(buyer, entitlement.id, "203.0.113.9");

    const { orders } = await adminHome({ orders: true });
    const row = (orders as { id: string; courseTitle: string; canEndAccess: boolean; download: unknown }[]).find((each) => each.id === order.id)!;
    assert.equal(row.courseTitle, guide.title, "Billing names the download");
    assert.deepEqual(row.download, { downloaded: true, revoked: false });
    assert.equal(row.canEndAccess, true);

    await recordManualRefund(actor, { orderId: order.id, amountCents: 25000, method: "bank_transfer", refundedAt: new Date().toISOString(), endAccess: true });
    const after = await check(admin().from("entitlements").select("revoked_at, revoke_reason, licensed_path").eq("id", entitlement.id).single());
    assert.equal(after.revoke_reason, "refunded");
    assert.ok(after.revoked_at);
    assert.equal(after.licensed_path, null, "The copy is recorded as deleted");
    const { data: gone } = await admin().storage.from(PRIVATE_BUCKET).download(entitlement.licensed_path!);
    assert.equal(gone, null, "The copy is gone from Storage");
    await assert.rejects(downloadLink(buyer, entitlement.id, "203.0.113.9"), /refunded/);
    assert.equal((await check(admin().from("order_refunds").select("credit_status").eq("order_id", order.id))).length, 1, "The refund is recorded for its credit note");
    const told = mails.find((mail) => mail.includes("Refund processed"));
    assert.ok(told?.includes("left your Library") && !told.includes("course access"), "The buyer is told the download has gone, not a course");
  });

  test("a refund with End access before the copy is made stops the worker making one", async () => {
    const buyer = await makePerson();
    const staff = await makePerson();
    await check(admin().from("user_roles").insert({ user_id: staff.id, role: "admin" }));
    const guide = await makeDownloadWithFile();
    const order = await paidDownload(buyer, guide.id);
    await recordManualRefund((await loadUser(staff.id))!, { orderId: order.id, amountCents: 25000, method: "payfast", refundedAt: new Date().toISOString(), endAccess: true });
    await processOrder(await reloadOrder(order.id), new Date());
    const entitlement = await check(admin().from("entitlements").select("revoke_reason, licensed_path, licensed_at").eq("order_id", order.id).single());
    assert.equal(entitlement.revoke_reason, "refunded");
    assert.equal(entitlement.licensed_path, null);
    assert.equal(entitlement.licensed_at, null, "No copy was made");
    assert.equal((await reloadOrder(order.id)).provision_status, "complete");
    assert.deepEqual(await libraryFor(buyer), []);
  });

  test("deleting an account deletes its copies; the export lists downloads first", async () => {
    const buyer = await makePerson();
    const guide = await makeDownloadWithFile();
    const order = await paidDownload(buyer, guide.id);
    await check(admin().from("checkouts").update({ licence_version: TERMS_VERSION, licence_accepted_at: new Date().toISOString() }).eq("id", order.checkout_id));
    await processOrder(order, new Date());
    const entitlement = await check(admin().from("entitlements").select("id, licensed_path").eq("order_id", order.id).single());
    await downloadLink(buyer, entitlement.id, "203.0.113.9");

    const exported = await personalDataExport(buyer.id);
    assert.equal(exported.downloads.length, 1);
    assert.equal(exported.downloads[0].download, guide.title);
    assert.equal(exported.downloads[0].timesDownloaded, 1);
    assert.equal(exported.downloads[0].downloadedAt.length, 1);
    assert.deepEqual(exported.digitalContentLicence.map((row) => row.version), [TERMS_VERSION]);
    assert.equal(exported.orders.find((row) => row.id === order.id)?.download, guide.title);
    assert.ok(!JSON.stringify(exported).includes("203.0.113.9"), "No address in the export");

    await deleteAccount(buyer, "DELETE", "http://localhost:3000");
    const after = await check(admin().from("entitlements").select("revoke_reason, licensed_path").eq("id", entitlement.id).single());
    assert.equal(after.revoke_reason, "account_deleted");
    assert.equal(after.licensed_path, null);
    const { data: gone } = await admin().storage.from(PRIVATE_BUCKET).download(entitlement.licensed_path!);
    assert.equal(gone, null, "Their copy, with their name on it, is gone");
  });

  test("the daily clean-up deletes copies a revocation left behind", async () => {
    const buyer = await makePerson();
    const guide = await makeDownloadWithFile();
    const order = await paidDownload(buyer, guide.id);
    await processOrder(order, new Date());
    const entitlement = await check(admin().from("entitlements").select("id, licensed_path").eq("order_id", order.id).single());
    // As if Storage failed when it was revoked.
    await check(admin().from("entitlements").update({ revoked_at: new Date().toISOString(), revoke_reason: "admin" }).eq("id", entitlement.id));
    assert.ok((await deleteRevokedCopies([entitlement.id])) === 1);
    const { data: gone } = await admin().storage.from(PRIVATE_BUCKET).download(entitlement.licensed_path!);
    assert.equal(gone, null);
    assert.equal(await deleteRevokedCopies([entitlement.id]), 0, "Nothing left to do");
  });
  test("a free download goes through without Payfast, with the licence recorded", async () => {
    const buyer = await makePerson();
    const leaflet = await makeDownloadWithFile();
    await check(admin().from("products").update({ price_cents: 0 }).eq("id", leaflet.id));
    await cart.addToCart(buyer, { lineType: "download", productId: leaflet.id });
    await assert.rejects(cart.checkoutCart(buyer, { separate: true, capacity: "personal" }, "http://localhost:3000"), /Digital content licence/, "Free still needs the licence");
    const result = await cart.checkoutCart(buyer, { separate: true, capacity: "personal", licence: true }, "http://localhost:3000");
    assert.equal(result.free, true);
    const [order] = (await check(admin().from("orders").select("*").eq("payer_user_id", buyer.id))) as Order[];
    made.checkouts.push(order.checkout_id);
    assert.equal(order.status, "paid");
    const started = await check(admin().from("checkouts").select("licence_version").eq("id", order.checkout_id).single());
    assert.equal(started.licence_version, TERMS_VERSION);
    assert.equal((await check(admin().from("cart_items").select("id").eq("user_id", buyer.id))).length, 0, "It left the cart");
    await processOrder(order, new Date());
    const [item] = await libraryFor(buyer);
    assert.equal(item?.ready, true, "It's in their Library");
  });

  test("when the course in a payment can't be set up, the download in it still is", async () => {
    const buyer = await makePerson();
    const guide = await makeDownloadWithFile();
    const course = await makeCourse();
    const lines = [(await priceLine(buyer, { lineType: "download", productId: guide.id })).line, (await priceLine(buyer, { lineType: "enrolment", courseId: course })).line];
    const result = await startCheckout(buyer.id, lines, { paid: true });
    made.checkouts.push(result.checkoutId);
    for (const order of result.orders as Order[]) await processOrder(order, new Date());
    const orders = (await check(admin().from("orders").select("type, provision_status").eq("checkout_id", result.checkoutId))) as { type: string; provision_status: string }[];
    assert.equal(orders.find((row) => row.type === "individual_enrolment")?.provision_status, "failed", "TalentLMS isn't there");
    assert.equal(orders.find((row) => row.type === "download_purchase")?.provision_status, "complete");
    assert.equal((await libraryFor(buyer))[0]?.ready, true);
    for (const invoice of await check(admin().from("checkout_invoices").select("*").eq("checkout_id", result.checkoutId))) {
      await processInvoice(invoice as never, new Date());
    }
    assert.ok(invoicesPosted.some((invoice) => invoice.LineItems.some((line) => line.Description.includes(guide.title))), "The download is invoiced all the same");
  });

  test("an upload that isn't a readable, unprotected PDF is refused and removed", async () => {
    const staff = await makePerson();
    await check(admin().from("user_roles").insert({ user_id: staff.id, role: "admin" }));
    const actor = (await loadUser(staff.id))!;
    const guide = await makeDownload();
    const put = async (bytes: Uint8Array) => {
      const path = paths.original(guide.id, crypto.randomUUID());
      await check(admin().storage.from(PRIVATE_BUCKET).upload(path, bytes, { contentType: "application/pdf" }));
      made.files.push(path);
      return path;
    };
    const exists = async (path: string) => (await admin().storage.from(PRIVATE_BUCKET).download(path)).data !== null;

    const notPdf = await put(new TextEncoder().encode("Just some text, not a PDF"));
    await assert.rejects(finishUpload(actor, guide.id, notPdf), /PDF/);
    assert.equal(await exists(notPdf), false, "The refused file is deleted");

    const pdf = new PdfDocument();
    pdf.text(72, 72, "Page one", { size: 14 });
    const good = pdf.toBytes("Leaflet");
    const locked = await put(Buffer.from(Buffer.from(good).toString("latin1").replace("trailer\n<< ", "trailer\n<< /Encrypt << /Filter /Standard >> "), "latin1"));
    await assert.rejects(finishUpload(actor, guide.id, locked), /protected/);
    assert.equal(await exists(locked), false);

    const fine = await put(good);
    assert.equal(await finishUpload(actor, guide.id, fine), 1);
    const row = await check(admin().from("products").select("file_path, page_count").eq("id", guide.id).single());
    assert.deepEqual(row, { file_path: fine, page_count: 1 });
  });
});
