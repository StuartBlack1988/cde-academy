// The order pipeline end to end: the real worker code and a real (local) database, with
// TalentLMS, Xero and email faked at fetch. Run with `npm run test:integration`; it needs the
// local Supabase stack (`npx supabase start`) and skips without it. It refuses any database
// that isn't on this machine, because it writes orders, people and the Xero connection.
//
// Each test makes its own person, course and orders and deletes them afterwards. The Xero
// connection row and the platform settings it changes are put back as they were.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(supabaseUrl);
const reachable = local && (await fetch(`${supabaseUrl}/auth/v1/health`).then((r) => r.ok, () => false));
const skip = !local
  ? "NEXT_PUBLIC_SUPABASE_URL is not a local Supabase; these tests only run against one"
  : !reachable
    ? "the local Supabase stack is not running (npx supabase start)"
    : false;

// The integrations are configured with fake hosts the fetch below answers.
process.env.TALENTLMS_DOMAIN = "talent.test";
process.env.TALENTLMS_API_KEY = "test";
process.env.XERO_CLIENT_ID = "test";
process.env.XERO_CLIENT_SECRET = "test";
delete process.env.RESEND_API_KEY;
process.env.PAYFAST_MERCHANT_ID = "10000100";
process.env.PAYFAST_PASSPHRASE = "it-passphrase";
delete process.env.PAYFAST_PROCESS_URL;
delete process.env.PAYFAST_VALIDATE_URL;

type Call = { host: string; path: string; method: string; body?: string };
const calls: Call[] = [];
const fake = {
  talentDown: false,
  identityDelayMs: 0,
  itnValid: true,
  /** How Payfast's refund query says a payment is refunded. */
  refundMethod: "PAYMENT_SOURCE" as "PAYMENT_SOURCE" | "BANK_PAYOUT",
  /** Payfast answers success to a refund but doesn't take it off the payment (what its sandbox did). */
  refundSwallowed: false,
};
/** What Payfast has left to refund on each payment, in cents; R1 000 until a refund is taken off. */
const refundable = new Map<string, number>();
let nextId = 1000;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const realFetch = globalThis.fetch;
globalThis.fetch = async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return realFetch(input, init);
  const method = init?.method ?? "GET";
  calls.push({ host: url.hostname, path: url.pathname, method, body: typeof init?.body === "string" ? init.body : undefined });
  if (url.hostname === "talent.test") {
    if (fake.talentDown) return json({ error: { message: "TalentLMS is down" } }, 500);
    return url.pathname.endsWith("/usersignup") ? json({ id: String(nextId++) }) : json({});
  }
  if (url.hostname === "identity.xero.com") {
    await new Promise((resolve) => setTimeout(resolve, fake.identityDelayMs));
    return json({ access_token: `access-${nextId++}`, refresh_token: `refresh-${nextId++}`, expires_in: 1800 });
  }
  if (url.hostname === "sandbox.payfast.co.za" && url.pathname === "/eng/query/validate") return new Response(fake.itnValid ? "VALID" : "INVALID");
  if (url.hostname === "api.payfast.co.za" && url.pathname.startsWith("/refunds/query/")) {
    const id = decodeURIComponent(url.pathname.split("/")[3]);
    const method = { method: fake.refundMethod };
    const banks = [{ bank_name: "FNB", label: "FNB" }];
    return json({ status: "REFUNDABLE", amount_available_for_refund: refundable.get(id) ?? 100000, refund_full: method, refund_partial: method, bank_names: banks, errors: [] });
  }
  if (url.hostname === "api.payfast.co.za" && url.pathname.startsWith("/refunds/") && method === "POST") {
    const id = decodeURIComponent(url.pathname.split("/")[2]);
    const form = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
    if (fake.refundMethod === "BANK_PAYOUT" && !form.get("bank_account_number")) return json({ code: 400, status: "failed", data: { response: "Bank details required" } }, 400);
    if (!fake.refundSwallowed) refundable.set(id, (refundable.get(id) ?? 100000) - Number(form.get("amount")));
    return json({ code: 200, status: "success", data: { response: true, message: "Success" } });
  }
  if (url.hostname === "api.xero.com") {
    const path = url.pathname.replace("/api.xro/2.0", "");
    if (path === "/Contacts") return method === "GET" ? json({ Contacts: [] }) : json({ Contacts: [{ ContactID: `contact-${nextId++}` }] });
    if (path === "/Invoices") return method === "GET" ? json({ Invoices: [] }) : json({ Invoices: [{ InvoiceID: `invoice-${nextId++}`, Total: 100, AmountDue: 100 }] });
    if (path === "/Payments") return json({ Payments: [{}] });
    if (path === "/CreditNotes") return method === "GET" ? json({ CreditNotes: [] }) : json({ CreditNotes: [{ CreditNoteID: `credit-${nextId}`, CreditNoteNumber: `CN-${nextId++}` }] });
    if (/^\/Invoices\/[^/]+\/Email$/.test(path)) return new Response(null, { status: 204 });
    if (/^\/(Invoices|CreditNotes)\/[^/]+\/History$/.test(path)) return json({ HistoryRecords: [{}] });
    if (/^\/Invoices\/[^/]+$/.test(path)) {
      const accept = new Headers(init?.headers).get("Accept") ?? "";
      return accept.includes("pdf") ? new Response("%PDF", { status: 200 }) : json({ Invoices: [{ InvoiceNumber: `INV-${path.split("/")[2]}` }] });
    }
  }
  throw new Error(`Unexpected request in a test: ${method} ${url}`);
};

// Emails are only logged without a Resend key; keep them out of the test output.
const mails: string[] = [];
const info = console.info;
console.info = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].startsWith("[mail:dev]")) mails.push(args[0]);
  else info(...args);
};

const { admin } = await import("../../lib/db.ts");
const { encryptString } = await import("../../lib/crypto.ts");
const { createProfile, loadUser } = await import("../../lib/accounts.ts");
const { processInvoice, processOrder, retryOrder } = await import("../../lib/commerce/worker.ts");
const { invoiceForOrder, startCheckout } = await import("../../lib/commerce/shared.ts");
const { upsertXeroContact } = await import("../../lib/xero.ts");
const { priceLine } = await import("../../lib/commerce/pricing.ts");
const cart = await import("../../lib/commerce/cart.ts");
const { sendCheckoutReceipt } = await import("../../lib/commerce/invoicing.ts");
const { handleItn } = await import("../../lib/commerce/checkout.ts");
const { decideRefund, refundOffer, requestRefund } = await import("../../lib/commerce/refunds.ts");
const { freeHoldAction } = await import("../../lib/commerce/holds.ts");
const { payfastItnSignature } = await import("../../lib/payfast.ts");
const { purgeStaleCartItems } = await import("../../lib/purge.ts");
const { MAX_ATTEMPTS } = await import("../../lib/retry.ts");
type Order = import("../../lib/commerce/shared.ts").Order;
type CheckoutLine = import("../../lib/commerce/shared.ts").CheckoutLine;

const run = Math.random().toString(36).slice(2, 8);
const made = { users: [] as string[], courses: [] as string[], orders: [] as string[], checkouts: [] as string[], organisations: [] as string[] };
let savedXero: Record<string, unknown> | null = null;
let savedClearingAccount: string | null = null;
let heldWorkerLock = false;

async function check<T>(query: PromiseLike<{ data: T; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

async function makePerson(): Promise<string> {
  const email = `it-${run}-${made.users.length}@example.test`;
  const { data, error } = await admin().auth.admin.createUser({ email, password: `Pw-${run}-${Math.random()}`, email_confirm: true });
  if (error || !data.user) throw new Error(error?.message ?? "No user");
  made.users.push(data.user.id);
  await createProfile(data.user.id, { username: `it_${run}_${made.users.length}`, name: "Test Learner", email, emailConfirmed: true }, ["student"]);
  return data.user.id;
}

async function makeCourse(): Promise<string> {
  const row = await check(
    admin()
      .from("courses")
      .insert({
        slug: `it-${run}-${made.courses.length}`,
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

const enrolmentLine = (course: string): CheckoutLine => ({
  organisation_id: null,
  bill_to_organisation_id: null,
  course_id: course,
  type: "individual_enrolment",
  quantity: 1,
  unit_amount_cents: 10000,
  amount_cents: 10000,
  refund_percent: 0,
  access_months: 3,
  metadata: {},
});

async function checkout(payer: string, lines: CheckoutLine[], paid: boolean) {
  const result = await startCheckout(payer, lines, { paid });
  made.checkouts.push(result.checkoutId);
  made.orders.push(...result.orders.map((order) => order.id));
  return result;
}

/** A one-order checkout, already paid, as an admin-recorded or confirmed payment leaves it. */
async function paidOrder(payer: string, course: string): Promise<Order> {
  return (await checkout(payer, [enrolmentLine(course)], true)).orders[0];
}

async function makeOrganisation(): Promise<string> {
  const row = await check(
    admin()
      .from("organisations")
      .insert({ name: `IT org ${run} ${made.organisations.length}`, billing_email_ciphertext: encryptString(`billing-${run}@example.test`) })
      .select("id")
      .single(),
  );
  made.organisations.push(row.id);
  return row.id;
}

async function invoiceOf(order: Order) {
  const invoice = await invoiceForOrder(order);
  assert.ok(invoice, "The order is on an invoice");
  return invoice;
}

/** One worker pass over an order: what it bought, then its invoice. */
async function work(order: Order, now: Date): Promise<boolean> {
  const provisioned = await processOrder(order, now);
  const invoiced = await processInvoice(await invoiceOf(order), now);
  return provisioned || invoiced;
}

async function reload(id: string): Promise<Order> {
  return (await check(admin().from("orders").select("*").eq("id", id).single())) as unknown as Order;
}

const callsTo = (host: string, path?: RegExp) => calls.filter((call) => call.host === host && (!path || path.test(call.path)));

describe("order pipeline", { skip }, () => {
  before(async () => {
    // processOrder renews the worker's lease, so hold the lock: a dev server's worker then
    // waits instead of running alongside.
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
    calls.length = 0;
    mails.length = 0;
    fake.talentDown = false;
    fake.identityDelayMs = 0;
    fake.itnValid = true;
  });

  after(async () => {
    if (made.orders.length) {
      await admin().from("enrolment_extensions").delete().in("order_id", made.orders);
      await admin().from("orders").update({ duplicate_of_enrolment: null }).in("id", made.orders);
      await admin().from("enrolments").delete().in("order_id", made.orders);
      await admin().from("seat_pools").delete().in("order_id", made.orders);
    }
    await admin().from("enrolments").delete().in("course_id", made.courses);
    // Deleting a checkout deletes its orders and invoices.
    await admin().from("checkouts").delete().in("id", made.checkouts);
    await admin().from("organisations").delete().in("id", made.organisations);
    await admin().from("courses").delete().in("id", made.courses);
    await admin().from("audit_log").delete().in("actor_id", made.users);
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

  test("a paid enrolment is set up in TalentLMS and invoiced in Xero", async () => {
    const order = await paidOrder(await makePerson(), await makeCourse());
    assert.equal(await work(order, new Date()), true);

    const done = await reload(order.id);
    assert.equal(done.provision_status, "complete");
    const invoice = await invoiceOf(done);
    assert.equal(invoice.invoice_status, "complete");
    assert.match(invoice.xero_invoice_id ?? "", /^invoice-/);
    const enrolment = await check(admin().from("enrolments").select("*").eq("order_id", order.id).single());
    assert.ok(enrolment.talentlms_user_id, "The enrolment has its TalentLMS user");
    assert.equal(enrolment.lms_access, "open");
    assert.equal(callsTo("talent.test", /usersignup$/).length, 1);
    assert.equal(callsTo("api.xero.com", /\/Payments$/).length, 1);
    assert.equal(await work(done, new Date()), false, "Nothing is left to do");
  });

  test("TalentLMS being down doesn't hold up the invoice, and access is retried later", async () => {
    const order = await paidOrder(await makePerson(), await makeCourse());
    fake.talentDown = true;
    const started = new Date();
    await work(order, started);

    const failed = await reload(order.id);
    assert.equal(failed.provision_status, "failed");
    assert.equal(failed.provision_error, "TalentLMS is down");
    assert.equal(failed.provision_failures, 1);
    assert.ok(failed.provision_retry_at && new Date(failed.provision_retry_at) > started, "A retry is scheduled");
    assert.equal((await invoiceOf(failed)).invoice_status, "complete", "Invoicing went ahead");

    assert.equal(await processOrder(failed, new Date()), false, "Not retried before its time");

    fake.talentDown = false;
    await processOrder(failed, new Date(new Date(failed.provision_retry_at!).getTime() + 1000));
    const fixed = await reload(order.id);
    assert.equal(fixed.provision_status, "complete");
    assert.equal(fixed.provision_error, null, "The old error is cleared");
    assert.equal(fixed.provision_failures, 0);
    assert.equal(fixed.provision_retry_at, null);
  });

  test("a failure doesn't write over other changes made to the order meanwhile", async () => {
    const order = await paidOrder(await makePerson(), await makeCourse());
    // Someone else changes the order after the worker read it.
    await check(admin().from("orders").update({ metadata: { note: "kept" }, note: "admin note" }).eq("id", order.id));
    fake.talentDown = true;
    await processOrder(order, new Date());

    const after = await reload(order.id);
    assert.equal(after.provision_status, "failed");
    assert.deepEqual(after.metadata, { note: "kept" });
    assert.equal(after.note, "admin note");
  });

  test("paying again for a course the payer is already on is held for an admin, not retried", async () => {
    const payer = await makePerson();
    const course = await makeCourse();
    const first = await paidOrder(payer, course);
    await work(first, new Date());
    const enrolment = await check(admin().from("enrolments").select("id").eq("order_id", first.id).single());

    const second = await paidOrder(payer, course);
    await work(second, new Date());
    const held = await reload(second.id);
    assert.equal(held.provision_status, "failed");
    assert.equal(held.duplicate_of_enrolment, enrolment.id);
    assert.equal(held.provision_failures, 0, "Not counted as a failed attempt");
    assert.equal((await invoiceOf(held)).invoice_status, "complete", "The payment is still invoiced");
    const enrolments = await check(admin().from("enrolments").select("id").eq("user_id", payer).eq("course_id", course));
    assert.equal(enrolments.length, 1, "No second enrolment");

    const muchLater = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    assert.equal(await processOrder(held, muchLater), false, "Never retried by the worker");
  });

  test("after the last attempt the worker stops until an admin presses Retry", async () => {
    const payer = await makePerson();
    const order = await paidOrder(payer, await makeCourse());
    await check(
      admin()
        .from("orders")
        .update({ provision_status: "failed", provision_failures: MAX_ATTEMPTS - 1, provision_retry_at: new Date(Date.now() - 1000).toISOString() })
        .eq("id", order.id),
    );
    fake.talentDown = true;
    await processOrder(await reload(order.id), new Date());

    const stopped = await reload(order.id);
    assert.equal(stopped.provision_failures, MAX_ATTEMPTS);
    assert.equal(stopped.provision_retry_at, null);
    const muchLater = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    assert.equal(await processOrder(stopped, muchLater), false, "The worker has given up");

    const person = await loadUser(payer);
    await retryOrder({ ...person!, roles: ["admin"] }, order.id);
    fake.talentDown = false;
    await processOrder(await reload(order.id), new Date());
    assert.equal((await reload(order.id)).provision_status, "complete");
  });

  test("invoicing failing stops after the last attempt, and Retry starts it again", async () => {
    const payer = await makePerson();
    const order = await paidOrder(payer, await makeCourse());
    const invoice = await invoiceOf(order);
    await check(
      admin()
        .from("checkout_invoices")
        .update({ invoice_status: "failed", invoice_failures: MAX_ATTEMPTS, invoice_retry_at: null })
        .eq("id", invoice.id),
    );
    assert.equal(await processInvoice(await invoiceOf(order), new Date()), false, "The worker has given up");

    const person = await loadUser(payer);
    await retryOrder({ ...person!, roles: ["admin"] }, order.id);
    assert.equal(await processInvoice(await invoiceOf(order), new Date()), true);
    assert.equal((await invoiceOf(order)).invoice_status, "complete");
  });

  test("a checkout pays for several orders, with one invoice per party billed", async () => {
    const payer = await makePerson();
    const org = await makeOrganisation();
    const [courseA, courseB, courseC] = [await makeCourse(), await makeCourse(), await makeCourse()];
    const forOrg = (course: string): CheckoutLine => ({
      ...enrolmentLine(course),
      organisation_id: org,
      bill_to_organisation_id: org,
      type: "seat_purchase",
      quantity: 2,
      unit_amount_cents: 9000,
      amount_cents: 18000,
    });
    const started = await checkout(payer, [enrolmentLine(courseA), forOrg(courseB), forOrg(courseC)], false);
    assert.equal(started.amountCents, 10000 + 18000 + 18000);
    assert.deepEqual(
      started.orders.map((order) => order.status),
      ["pending", "pending", "pending"],
    );
    const invoices = await check(admin().from("checkout_invoices").select("*").eq("checkout_id", started.checkoutId));
    assert.equal(invoices.length, 2, "One for the organisation, one for the person");
    assert.equal(invoices.find((row) => row.bill_to_organisation_id === org)?.amount_cents, 36000);
    assert.equal(invoices.find((row) => row.bill_to_organisation_id === null)?.amount_cents, 10000);

    // Payfast confirms the payment once; a repeated notification changes nothing.
    assert.equal(await check(admin().rpc("mark_checkout_paid", { p_checkout: started.checkoutId, p_pf_payment_id: `pf-${run}` })), true);
    assert.equal(await check(admin().rpc("mark_checkout_paid", { p_checkout: started.checkoutId, p_pf_payment_id: `pf-${run}` })), false);
    const paid = await Promise.all(started.orders.map((order) => reload(order.id)));
    assert.deepEqual(
      paid.map((order) => [order.status, order.pf_payment_id]),
      paid.map(() => ["paid", `pf-${run}`]),
    );

    for (const order of paid) await work(order, new Date());
    const done = await check(admin().from("checkout_invoices").select("*").eq("checkout_id", started.checkoutId));
    assert.ok(done.every((row) => row.invoice_status === "complete"));
    assert.equal(new Set(done.map((row) => row.xero_invoice_id)).size, 2, "Two Xero invoices");
    assert.equal(callsTo("api.xero.com", /\/Payments$/).length, 2, "Each invoice is marked paid once");
    const pools = await check(admin().from("seat_pools").select("id").eq("organisation_id", org));
    assert.equal(pools.length, 2, "Both seat purchases were set up");
  });

  test("every course is a product, orders name it, and organisation cart lines stay billed to the organisation", async () => {
    const course = await makeCourse();
    const product = await check(admin().from("products").select("*").eq("course_id", course).single());
    assert.equal(product.kind, "course", "Making a course makes its product");
    assert.equal(product.price_cents, null, "A course's prices stay on the course");

    const order = await paidOrder(await makePerson(), course);
    assert.equal(order.product_id, product.id, "The order names the course's product");

    const payer = order.payer_user_id;
    const org = await makeOrganisation();
    const unbilled = await admin()
      .from("cart_items")
      .insert({ user_id: payer, organisation_id: org, bill_to_organisation_id: null, line_type: "seats", product_id: product.id, quantity: 2 });
    assert.equal(unbilled.error?.code, "23514", "Seats can't be invoiced to the person");
    const personal = await admin()
      .from("cart_items")
      .insert({ user_id: payer, line_type: "enrolment", product_id: product.id })
      .select("id")
      .single();
    assert.equal(personal.error, null, "A personal enrolment line can be invoiced to the person");
    const again = await admin().from("cart_items").insert({ user_id: payer, line_type: "enrolment", product_id: product.id });
    assert.equal(again.error?.code, "23505", "The same course is in the cart once");
    await admin().from("cart_items").delete().eq("user_id", payer);
  });

  test("priceLine prices each kind of line and decides who it's invoiced to", async () => {
    const payerId = await makePerson();
    const course = await makeCourse();
    const org = await makeOrganisation();
    const person = (await loadUser(payerId))!;
    const orgAdmin = { ...person, roles: [...person.roles, "client" as const], organisationId: org, orgPermissions: ["buy_seats" as const] };
    const noBuying = { ...orgAdmin, orgPermissions: [] };

    const enrolment = await priceLine(person, { lineType: "enrolment", courseId: course });
    assert.equal(enrolment.line.amount_cents, 10000);
    assert.equal(enrolment.line.bill_to_organisation_id, null, "A personal line is invoiced to the person by default");
    assert.equal(enrolment.line.access_months, 3);

    const seats = await priceLine(orgAdmin, { lineType: "seats", courseId: course, quantity: 3, billToOrganisationId: null });
    assert.equal(seats.line.amount_cents, 27000);
    assert.equal(seats.line.organisation_id, org);
    assert.equal(seats.line.bill_to_organisation_id, org, "Seats are always invoiced to the organisation");
    await assert.rejects(priceLine(noBuying, { lineType: "seats", courseId: course, quantity: 1 }), /permission/);

    const forOrg = await priceLine(orgAdmin, { lineType: "enrolment", courseId: course, billToOrganisationId: org });
    assert.equal(forOrg.line.bill_to_organisation_id, org, "An admin who buys for the organisation can invoice their course to it");
    assert.equal(forOrg.line.organisation_id, null, "It's still their own enrolment");
    await assert.rejects(priceLine(noBuying, { lineType: "enrolment", courseId: course, billToOrganisationId: org }), /invoice this to that organisation/);
    await assert.rejects(priceLine(person, { lineType: "enrolment", courseId: course, billToOrganisationId: org }), /invoice this to that organisation/);

    // Once enrolled, the course can't be bought again, but access ended can be extended, with the lapsed fee.
    const order = await paidOrder(payerId, course);
    await work(order, new Date());
    await assert.rejects(priceLine(person, { lineType: "enrolment", courseId: course }), /already/);
    const enrolled = await check(admin().from("enrolments").select("id").eq("order_id", order.id).single());
    await check(admin().from("enrolments").update({ access_ends_at: new Date(Date.now() - 86_400_000).toISOString() }).eq("id", enrolled.id));
    const fee = (await check(admin().from("platform_settings").select("lapsed_extension_fee_cents").eq("id", 1).single())).lapsed_extension_fee_cents;
    const extension = await priceLine(person, { lineType: "individual_extension", courseId: course, enrolmentIds: [enrolled.id], months: 2 });
    assert.equal(extension.line.quantity, 2);
    assert.equal(extension.line.amount_cents, 2 * 5000 + fee);
    assert.deepEqual(extension.line.metadata.lapsedEnrolmentIds, fee ? [enrolled.id] : undefined);

    await check(admin().from("courses").update({ published: false }).eq("id", course));
    await assert.rejects(priceLine(orgAdmin, { lineType: "seats", courseId: course, quantity: 1 }), /isn't available/);
    const stillExtends = await priceLine(person, { lineType: "individual_extension", courseId: course, enrolmentIds: [enrolled.id] });
    assert.equal(stillExtends.line.type, "individual_extension", "An unpublished course can still be extended");
  });

  test("a one-line cart starts a pending checkout and Payfast is sent its id, total and name", async () => {
    const payerId = await makePerson();
    const course = await makeCourse();
    const { slug, title } = await check(admin().from("courses").select("slug, title").eq("id", course).single());
    const person = (await loadUser(payerId))!;
    await cart.addToCart(person, { lineType: "enrolment", courseId: await cart.courseIdForSlug(slug) });
    const result = await cart.checkoutCart(person, { separate: true, capacity: "personal" }, "http://localhost:3000");
    assert.equal(result.free, false);
    const fields = (result as { fields: Record<string, string> }).fields;
    const checkoutId = fields.m_payment_id;
    made.checkouts.push(checkoutId);
    const orders = await check(admin().from("orders").select("id, status, type").eq("checkout_id", checkoutId));
    made.orders.push(...orders.map((order) => order.id));
    assert.deepEqual(orders.map((order) => [order.type, order.status]), [["individual_enrolment", "pending"]]);
    assert.equal(fields.amount, "100.00");
    assert.ok(fields.item_name.startsWith(title), "One line is named by its description");
    assert.match(fields.return_url, /\/cart\?paid=1$/);
    const checkoutRow = await check(admin().from("checkouts").select("amount_cents, status").eq("id", checkoutId).single());
    assert.deepEqual(checkoutRow, { amount_cents: 10000, status: "pending" });
  });

  async function cartBuyer() {
    const payerId = await makePerson();
    const org = await makeOrganisation();
    const person = (await loadUser(payerId))!;
    return { org, orgAdmin: { ...person, roles: [...person.roles, "client" as const], organisationId: org, orgPermissions: ["buy_seats" as const] } };
  }

  async function payCart(user: Awaited<ReturnType<typeof cartBuyer>>["orgAdmin"], choice: { separate: boolean; capacity: "organisation" | "personal" }) {
    const result = await cart.checkoutCart(user, choice, "http://localhost:3000");
    assert.equal(result.free, false);
    const checkoutId = (result as { fields: Record<string, string> }).fields.m_payment_id;
    made.checkouts.push(checkoutId);
    const orders = await check(admin().from("orders").select("*").eq("checkout_id", checkoutId));
    made.orders.push(...orders.map((order) => order.id));
    const invoices = await check(admin().from("checkout_invoices").select("*").eq("checkout_id", checkoutId));
    return { checkoutId, orders, invoices, fields: (result as { fields: Record<string, string> }).fields };
  }

  const cartIds = async (userId: string) => (await check(admin().from("cart_items").select("id, line_type").eq("user_id", userId))).map((row) => row.line_type).sort();

  test("cart: an organisation admin's mixed cart is paid separately, one capacity at a time", async () => {
    const { org, orgAdmin } = await cartBuyer();
    const [ownCourse, seatCourse] = [await makeCourse(), await makeCourse()];
    await cart.addToCart(orgAdmin, { lineType: "seats", courseId: seatCourse, quantity: 2 });
    await cart.addToCart(orgAdmin, { lineType: "seats", courseId: seatCourse, quantity: 3 });
    await cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: ownCourse });
    await assert.rejects(cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: ownCourse }), /already in your cart/);

    let view = await cart.cartView(orgAdmin, undefined);
    assert.equal(view.lines.length, 2, "The seats joined one line");
    const seatLine = view.lines.find((line) => line.lineType === "seats")!;
    const ownLine = view.lines.find((line) => line.lineType === "enrolment")!;
    assert.equal(seatLine.quantity, 5);
    assert.equal(seatLine.canChangeBillTo, false);
    assert.equal(ownLine.capacity, "organisation", "An admin's own course is invoiced to the organisation by default");
    assert.equal(view.parties.both, false);

    await cart.updateCartLine(orgAdmin, ownLine.id, { billTo: "personal" });
    await assert.rejects(cart.updateCartLine(orgAdmin, seatLine.id, { billTo: "personal" }), /can't be changed/);
    view = await cart.cartView(orgAdmin, undefined);
    assert.equal(view.parties.both, true);
    assert.deepEqual(view.totals, { organisationCents: 45000, personalCents: 10000, totalCents: 55000 });

    const first = await payCart(orgAdmin, { separate: true, capacity: "organisation" });
    assert.equal(first.fields.amount, "450.00");
    assert.deepEqual(first.orders.map((order) => [order.type, order.quantity, order.bill_to_organisation_id]), [["seat_purchase", 5, org]]);
    assert.equal(first.invoices.length, 1);
    assert.deepEqual(await cartIds(orgAdmin.id), ["enrolment", "seats"], "Nothing leaves the cart until it's paid");
    await check(admin().rpc("mark_checkout_paid", { p_checkout: first.checkoutId, p_pf_payment_id: `pf-a-${run}` }));
    assert.deepEqual(await cartIds(orgAdmin.id), ["enrolment"], "Paid lines leave the cart; the rest stay");

    const second = await payCart(orgAdmin, { separate: true, capacity: "personal" });
    assert.equal(second.fields.amount, "100.00");
    assert.deepEqual(second.orders.map((order) => [order.type, order.bill_to_organisation_id]), [["individual_enrolment", null]]);
    await check(admin().rpc("mark_checkout_paid", { p_checkout: second.checkoutId, p_pf_payment_id: `pf-b-${run}` }));
    assert.deepEqual(await cartIds(orgAdmin.id), []);
  });

  test("cart: paid together, one payment gives one invoice per party", async () => {
    const { org, orgAdmin } = await cartBuyer();
    const [ownCourse, seatCourse] = [await makeCourse(), await makeCourse()];
    await cart.addToCart(orgAdmin, { lineType: "seats", courseId: seatCourse, quantity: 2 });
    await cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: ownCourse });
    const own = (await cart.cartView(orgAdmin, undefined)).lines.find((line) => line.lineType === "enrolment")!;
    await cart.updateCartLine(orgAdmin, own.id, { billTo: "personal" });

    const paid = await payCart(orgAdmin, { separate: false, capacity: "organisation" });
    assert.equal(paid.fields.amount, "280.00");
    assert.match(paid.fields.item_name, /^CDE Academy order [0-9A-F]{8}$/);
    assert.equal(paid.orders.length, 2);
    assert.deepEqual(
      paid.invoices.map((invoice) => [invoice.bill_to_organisation_id, invoice.amount_cents]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      [[org, 18000], [null, 10000]].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  test("receipt: one email to the payer per payment, once every invoice is done, with all of them attached", async () => {
    const { orgAdmin } = await cartBuyer();
    const [ownCourse, seatCourse] = [await makeCourse(), await makeCourse()];
    await cart.addToCart(orgAdmin, { lineType: "seats", courseId: seatCourse, quantity: 2 });
    await cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: ownCourse });
    const own = (await cart.cartView(orgAdmin, undefined)).lines.find((line) => line.lineType === "enrolment")!;
    await cart.updateCartLine(orgAdmin, own.id, { billTo: "personal" });
    const paid = await payCart(orgAdmin, { separate: false, capacity: "organisation" });
    await check(admin().rpc("mark_checkout_paid", { p_checkout: paid.checkoutId, p_pf_payment_id: `pf-r-${run}` }));
    mails.length = 0;
    const receipts = () => mails.filter((mail) => mail.includes(`To ${orgAdmin.email}`) && mail.includes("Payment received: CDE Academy order"));

    const [first, second] = paid.invoices;
    await processInvoice(first, new Date());
    await sendCheckoutReceipt(paid.checkoutId);
    assert.equal(receipts().length, 0, "Not while an invoice is still to be made");

    await processInvoice(second, new Date());
    await sendCheckoutReceipt(paid.checkoutId);
    await sendCheckoutReceipt(paid.checkoutId);
    assert.equal(receipts().length, 1, "Sent once");
    assert.match(receipts()[0], /Your 2 invoices are attached/);
    assert.match(receipts()[0], /Invoiced to Test Learner \(you\)/);
    assert.match(receipts()[0], /2 seats/);
    const row = await check(admin().from("checkouts").select("receipt_sent_at").eq("id", paid.checkoutId).single());
    assert.ok(row.receipt_sent_at);
  });

  /** Payfast's notification for a checkout, signed with the test passphrase, as Payfast posts it (empty custom fields included). */
  function itnBody(fields: Record<string, string>): string {
    const all = { merchant_id: "10000100", payment_status: "COMPLETE", custom_str2: "", custom_int1: "", ...fields };
    return new URLSearchParams({ ...all, signature: payfastItnSignature(all, "it-passphrase") }).toString();
  }

  test("ITN: Payfast's notification pays a learner's two-course cart; a repeat changes nothing; wrong ones are refused", async () => {
    const person = (await loadUser(await makePerson()))!;
    const [first, second] = [await makeCourse(), await makeCourse()];
    await cart.addToCart(person, { lineType: "enrolment", courseId: first });
    await cart.addToCart(person, { lineType: "enrolment", courseId: second });
    const result = await cart.checkoutCart(person, { separate: true, capacity: "personal" }, "http://localhost:3000");
    const checkoutId = (result as { fields: Record<string, string> }).fields.m_payment_id;
    made.checkouts.push(checkoutId);
    const orders = await check(admin().from("orders").select("id").eq("checkout_id", checkoutId));
    made.orders.push(...orders.map((order) => order.id));
    assert.equal(orders.length, 2);
    assert.equal((await check(admin().from("checkout_invoices").select("id").eq("checkout_id", checkoutId))).length, 1, "One invoice, to the person");

    await assert.rejects(handleItn(itnBody({ m_payment_id: checkoutId, pf_payment_id: `pf-i-${run}`, amount_gross: "150.00" })), /Amount does not match/);
    const forged = itnBody({ m_payment_id: checkoutId, pf_payment_id: `pf-i-${run}`, amount_gross: "200.00" }).replace("amount_gross=200.00", "amount_gross=2.00");
    await assert.rejects(handleItn(forged), /signature/);
    fake.itnValid = false;
    await assert.rejects(handleItn(itnBody({ m_payment_id: checkoutId, pf_payment_id: `pf-i-${run}`, amount_gross: "200.00" })), /did not validate/);
    fake.itnValid = true;
    assert.equal((await check(admin().from("checkouts").select("status").eq("id", checkoutId).single())).status, "pending");
    assert.equal(await cart.cartCount(person, undefined), 2, "Nothing leaves the cart until Payfast confirms");

    const good = itnBody({ m_payment_id: checkoutId, pf_payment_id: `pf-i-${run}`, amount_gross: "200.00" });
    await handleItn(good);
    await handleItn(good);
    const paid = await check(admin().from("orders").select("status, pf_payment_id").eq("checkout_id", checkoutId));
    assert.deepEqual(paid.map((order) => [order.status, order.pf_payment_id]), [["paid", `pf-i-${run}`], ["paid", `pf-i-${run}`]]);
    assert.equal(await cart.cartCount(person, undefined), 0, "The paid lines left the cart");
  });

  test("refund one line of a payment that also paid for an organisation's seats: only that line's share, to that line's party", async () => {
    const { orgAdmin } = await cartBuyer();
    const [ownCourse, seatCourse] = [await makeCourse(), await makeCourse()];
    await cart.addToCart(orgAdmin, { lineType: "seats", courseId: seatCourse, quantity: 2 });
    await cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: ownCourse });
    const own = (await cart.cartView(orgAdmin, undefined)).lines.find((line) => line.lineType === "enrolment")!;
    await cart.updateCartLine(orgAdmin, own.id, { billTo: "personal" });
    const paid = await payCart(orgAdmin, { separate: false, capacity: "organisation" });
    await handleItn(itnBody({ m_payment_id: paid.checkoutId, pf_payment_id: `pf-f-${run}`, amount_gross: "280.00" }));
    for (const order of paid.orders) await work(await reload(order.id), new Date());
    const enrolment = await check(admin().from("enrolments").select("id").eq("course_id", ownCourse).eq("user_id", orgAdmin.id).single());

    calls.length = 0;
    const quote = await requestRefund(orgAdmin, enrolment.id, "http://localhost:3000");
    assert.ok(quote.refundableCents > 0 && quote.refundableCents <= 10000, "At most the course's own R100, not the whole R280");
    const request = await check(admin().from("refund_requests").select("id").eq("enrolment_id", enrolment.id).single());
    await decideRefund({ ...orgAdmin, roles: ["admin"] }, request.id, "process");
    const refunds = callsTo("api.payfast.co.za", /^\/refunds\//).filter((call) => call.method === "POST");
    assert.equal(refunds.length, 1);
    assert.equal(refunds[0].path, `/refunds/pf-f-${run}`, "Refunded from the shared payment");
    const refundBody = new URLSearchParams(refunds[0].body ?? "");
    assert.equal(Number(refundBody.get("amount")), quote.refundableCents);
    assert.ok(refundBody.get("reason") && refundBody.get("notify_buyer"), "Payfast requires a reason and notify_buyer");
    const contact = callsTo("api.xero.com", /^\/api.xro\/2.0\/Contacts$/).find((call) => call.method !== "GET");
    assert.match(contact?.body ?? "", /Test Learner/, "The credit note goes to the person, whose invoice the course was on");
    const personalInvoice = paid.invoices.find((invoice) => invoice.bill_to_organisation_id === null)!;
    const { xero_invoice_id: invoiceId } = await check(admin().from("checkout_invoices").select("xero_invoice_id").eq("id", personalInvoice.id).single());
    const credit = callsTo("api.xero.com", /^\/api.xro\/2.0\/CreditNotes$/).find((call) => call.method === "POST");
    assert.match(credit?.body ?? "", new RegExp(`refund on invoice INV-${invoiceId}`), "The credit note names the invoice it refunds");
    const invoiceNote = callsTo("api.xero.com", new RegExp(`^/api.xro/2.0/Invoices/${invoiceId}/History$`));
    assert.equal(invoiceNote.length, 1, "The person's invoice notes the refund");
    assert.match(invoiceNote[0].body ?? "", /refunded by credit note CN-/);
    const done = await check(admin().from("refund_requests").select("status, credit_status").eq("id", request.id).single());
    assert.deepEqual(done, { status: "processed", credit_status: "complete" });
    const seatsStill = await check(admin().from("seat_pools").select("seats_left").eq("course_id", seatCourse));
    assert.deepEqual(seatsStill, [{ seats_left: 2 }], "The organisation's seats are untouched");
    await admin().from("refund_requests").delete().eq("id", request.id);
  });

  /** A course an organisation admin bought for themselves through Payfast, and their refund request for it. */
  async function refundablePurchase(tag: string) {
    const { orgAdmin } = await cartBuyer();
    const course = await makeCourse();
    await cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: course });
    const line = (await cart.cartView(orgAdmin, undefined)).lines[0];
    await cart.updateCartLine(orgAdmin, line.id, { billTo: "personal" });
    const paid = await payCart(orgAdmin, { separate: true, capacity: "personal" });
    const pfPaymentId = `pf-${tag}-${run}`;
    await handleItn(itnBody({ m_payment_id: paid.checkoutId, pf_payment_id: pfPaymentId, amount_gross: "100.00" }));
    for (const order of paid.orders) await work(await reload(order.id), new Date());
    const enrolment = await check(admin().from("enrolments").select("id").eq("course_id", course).eq("user_id", orgAdmin.id).single());
    return { orgAdmin, enrolmentId: enrolment.id, pfPaymentId, asAdmin: { ...orgAdmin, roles: ["admin" as const] } };
  }

  test("refunds switched off: no refund is offered and requests are refused", async () => {
    const { orgAdmin, enrolmentId } = await refundablePurchase("off");
    await check(admin().from("platform_settings").update({ refunds_enabled: false }).eq("id", 1).select("id"));
    try {
      await assert.rejects(requestRefund(orgAdmin, enrolmentId, "http://localhost:3000"), /can't be requested/);
      const { data } = await admin().from("refund_requests").select("id").eq("enrolment_id", enrolmentId);
      assert.deepEqual(data, [], "No request was made");
    } finally {
      await admin().from("platform_settings").update({ refunds_enabled: true }).eq("id", 1);
    }
    const quote = await requestRefund(orgAdmin, enrolmentId, "http://localhost:3000");
    assert.ok(quote.refundableCents > 0, "Back on, it can be requested");
    await admin().from("refund_requests").delete().eq("enrolment_id", enrolmentId);
  });

  test("progress above the refund limit: no refund is offered and requests are refused; at the limit it can be asked for", async () => {
    const { orgAdmin, enrolmentId } = await refundablePurchase("limit");
    const enrolment = async () => (await check(admin().from("enrolments").select("*").eq("id", enrolmentId).single())) as never;
    await check(admin().from("enrolments").update({ progress_percent: 31 }).eq("id", enrolmentId).select("id"));
    await check(admin().from("platform_settings").update({ refund_max_progress_percent: 30 }).eq("id", 1).select("id"));
    try {
      assert.deepEqual(await refundOffer(orgAdmin, await enrolment()), { canRefund: false, refundStatus: null, refundLimitPercent: 30 });
      await assert.rejects(requestRefund(orgAdmin, enrolmentId, "http://localhost:3000"), /more than 30%/);
      const { data } = await admin().from("refund_requests").select("id").eq("enrolment_id", enrolmentId);
      assert.deepEqual(data, [], "No request was made");

      await check(admin().from("enrolments").update({ progress_percent: 30 }).eq("id", enrolmentId).select("id"));
      assert.equal((await refundOffer(orgAdmin, await enrolment())).canRefund, true, "Exactly at the limit is still allowed");
      const quote = await requestRefund(orgAdmin, enrolmentId, "http://localhost:3000");
      assert.ok(quote.refundableCents > 0);
      // Judged only when asked: progress after the request doesn't undo it.
      await check(admin().from("enrolments").update({ progress_percent: 80 }).eq("id", enrolmentId).select("id"));
      const request = await check(admin().from("refund_requests").select("id").eq("enrolment_id", enrolmentId).single());
      await decideRefund({ ...orgAdmin, roles: ["admin"] }, request.id, "process");
      assert.equal((await check(admin().from("refund_requests").select("status").eq("id", request.id).single())).status, "processed");
    } finally {
      await admin().from("platform_settings").update({ refund_max_progress_percent: 100 }).eq("id", 1);
      await admin().from("refund_requests").delete().eq("enrolment_id", enrolmentId);
    }
  });

  test("a refunded course can be bought again, as a new enrolment that leaves the refunded one as it was", async () => {
    const { orgAdmin, enrolmentId } = await refundablePurchase("rebuy");
    await requestRefund(orgAdmin, enrolmentId, "http://localhost:3000");
    const request = await check(admin().from("refund_requests").select("id").eq("enrolment_id", enrolmentId).single());
    try {
      await decideRefund({ ...orgAdmin, roles: ["admin"] }, request.id, "process");
      const old = await check(admin().from("enrolments").select("course_id, revoke_reason, lms_access").eq("id", enrolmentId).single());
      assert.deepEqual([old.revoke_reason, old.lms_access], ["refunded", "revoked"]);

      await cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: old.course_id });
      const line = (await cart.cartView(orgAdmin, undefined)).lines[0];
      assert.equal(line.issue, null, "The refunded enrolment doesn't block buying the course");
      await cart.updateCartLine(orgAdmin, line.id, { billTo: "personal" });
      const paid = await payCart(orgAdmin, { separate: true, capacity: "personal" });
      await handleItn(itnBody({ m_payment_id: paid.checkoutId, pf_payment_id: `pf-rebuy2-${run}`, amount_gross: "100.00" }));
      for (const order of paid.orders) await work(await reload(order.id), new Date());
      const after = await check(admin().from("orders").select("provision_status, provision_error").eq("id", paid.orders[0].id).single());
      assert.deepEqual(after, { provision_status: "complete", provision_error: null }, "Provisioned, not held as a duplicate purchase");

      const rows = await check(admin().from("enrolments").select("id, revoke_reason, lms_access").eq("course_id", old.course_id).eq("user_id", orgAdmin.id));
      assert.equal(rows.length, 2);
      const fresh = rows.find((row) => row.id !== enrolmentId)!;
      assert.deepEqual([fresh.revoke_reason, fresh.lms_access], [null, "open"]);
      assert.equal((await check(admin().from("enrolments").select("revoke_reason").eq("id", enrolmentId).single())).revoke_reason, "refunded", "The refunded one is untouched");

      await assert.rejects(cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: old.course_id }), /already enrolled/, "Bought again, it can't be bought a third time");
    } finally {
      await admin().from("refund_requests").delete().eq("id", request.id);
    }
  });

  test("refund of a payment Payfast pays out to a bank: the admin is asked for the account, then it is sent with it", async () => {
    const { orgAdmin, enrolmentId, pfPaymentId, asAdmin } = await refundablePurchase("bank");
    const quote = await requestRefund(orgAdmin, enrolmentId, "http://localhost:3000");
    const request = await check(admin().from("refund_requests").select("id").eq("enrolment_id", enrolmentId).single());
    fake.refundMethod = "BANK_PAYOUT";
    try {
      calls.length = 0;
      const first = await decideRefund(asAdmin, request.id, "process");
      assert.deepEqual(first.bankAccountNeeded, { banks: [{ value: "FNB", label: "FNB" }], amountCents: quote.refundableCents, pfPaymentId });
      assert.equal(callsTo("api.payfast.co.za", /^\/refunds\//).filter((call) => call.method === "POST").length, 0, "Nothing was sent without the account");
      const waiting = await check(admin().from("refund_requests").select("status, payfast_check").eq("id", request.id).single());
      assert.deepEqual(waiting, { status: "requested", payfast_check: null }, "The request waits for the account, free to process again");

      const account = { holder: "Test Learner", bank: "FNB", branchCode: "250655", accountNumber: "62000000000", accountType: "current" as const };
      assert.deepEqual(await decideRefund(asAdmin, request.id, "process", undefined, account), {});
      const sent = callsTo("api.payfast.co.za", /^\/refunds\//).filter((call) => call.method === "POST");
      assert.equal(sent.length, 1);
      const body = new URLSearchParams(sent[0].body ?? "");
      assert.deepEqual(
        [body.get("bank_account_holder"), body.get("bank_name"), body.get("bank_branch_code"), body.get("bank_account_number"), body.get("bank_account_type")],
        ["Test Learner", "FNB", "250655", "62000000000", "current"],
      );
      const done = await check(admin().from("refund_requests").select("status, payfast_refund_ids").eq("id", request.id).single());
      assert.equal(done.status, "processed");
      assert.doesNotMatch(JSON.stringify(done.payfast_refund_ids), /62000000000/, "The account isn't stored");
    } finally {
      fake.refundMethod = "PAYMENT_SOURCE";
      await admin().from("refund_requests").delete().eq("id", request.id);
    }
  });

  test("a refund Payfast says yes to but doesn't take off the payment is held for an admin to check, not recorded as paid", async () => {
    const { orgAdmin, enrolmentId, asAdmin } = await refundablePurchase("swallowed");
    await requestRefund(orgAdmin, enrolmentId, "http://localhost:3000");
    const request = await check(admin().from("refund_requests").select("id").eq("enrolment_id", enrolmentId).single());
    fake.refundSwallowed = true;
    try {
      await assert.rejects(decideRefund(asAdmin, request.id, "process"), /still shows R/);
      const held = await check(admin().from("refund_requests").select("status, payfast_check, payfast_refund_ids").eq("id", request.id).single());
      assert.equal(held.status, "processing");
      assert.ok(held.payfast_check, "An admin must check Payfast before it goes on");
      assert.deepEqual(held.payfast_refund_ids, [], "Not recorded as refunded");
      const access = await check(admin().from("enrolments").select("revoke_reason").eq("id", enrolmentId).single());
      assert.notEqual(access.revoke_reason, "refunded", "Course access isn't ended");
    } finally {
      fake.refundSwallowed = false;
      await admin().from("refund_requests").delete().eq("id", request.id);
    }
  });

  test("an organisation's cart, left on the default, is one payment and one invoice to the organisation with its VAT number", async () => {
    const { org, orgAdmin } = await cartBuyer();
    await check(admin().from("organisations").update({ vat_registered: true, vat_number: "4123456789" }).eq("id", org));
    const [a, b, own] = [await makeCourse(), await makeCourse(), await makeCourse()];
    await cart.addToCart(orgAdmin, { lineType: "seats", courseId: a, quantity: 3 });
    await cart.addToCart(orgAdmin, { lineType: "seats", courseId: b, quantity: 1 });
    await cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: own });
    const view = await cart.cartView(orgAdmin, undefined);
    assert.equal(view.parties.both, false, "Their own course defaults to the organisation too");

    const paid = await payCart(orgAdmin, { separate: true, capacity: "organisation" });
    assert.equal(paid.fields.amount, "460.00");
    assert.equal(paid.invoices.length, 1);
    assert.equal(paid.invoices[0].bill_to_organisation_id, org);
    await handleItn(itnBody({ m_payment_id: paid.checkoutId, pf_payment_id: `pf-o-${run}`, amount_gross: "460.00" }));
    calls.length = 0;
    for (const order of paid.orders) await work(await reload(order.id), new Date());
    const contact = callsTo("api.xero.com", /^\/api.xro\/2.0\/Contacts$/).find((call) => call.method !== "GET");
    assert.match(contact?.body ?? "", /"TaxNumber":"4123456789"/);
    assert.equal(callsTo("api.xero.com", /^\/api.xro\/2.0\/Invoices$/).filter((call) => call.method !== "GET").length, 1, "One invoice");
    const pools = await check(admin().from("seat_pools").select("course_id, seats_left").eq("organisation_id", org));
    assert.deepEqual(pools.map((pool) => pool.seats_left).sort(), [1, 3]);
    assert.equal(await cart.cartCount(orgAdmin, undefined), 0);
  });

  test("cart: lines being paid for can't be paid for again or changed until released; a line changed since stays after payment", async () => {
    const { orgAdmin } = await cartBuyer();
    const seatCourse = await makeCourse();
    await cart.addToCart(orgAdmin, { lineType: "seats", courseId: seatCourse, quantity: 5 });
    const first = await payCart(orgAdmin, { separate: true, capacity: "organisation" });
    assert.match(first.fields.cancel_url, new RegExp(`/cart\\?cancelled=${first.checkoutId}$`), "Cancelling at Payfast names the payment to release");

    // Back from Payfast before it confirms the payment.
    const view = await cart.cartView(orgAdmin, undefined);
    const line = view.lines[0];
    assert.equal(line.payment?.checkoutId, first.checkoutId, "The line shows as being paid for");
    assert.equal(view.totals.totalCents, 0, "and isn't in what's left to pay");
    await assert.rejects(cart.checkoutCart(orgAdmin, { separate: true, capacity: "organisation" }, "http://localhost:3000"), /in progress/);
    await assert.rejects(cart.addToCart(orgAdmin, { lineType: "seats", courseId: seatCourse, quantity: 5 }), /in progress/);
    await assert.rejects(cart.updateCartLine(orgAdmin, line.id, { quantity: 10 }), /in progress/);
    await assert.rejects(cart.removeFromCart(orgAdmin, line.id), /in progress/);

    // Released (they left Payfast without paying), then changed to 10 seats.
    await cart.releasePayment(orgAdmin, first.checkoutId);
    assert.equal((await cart.cartView(orgAdmin, undefined)).lines[0].payment, null);
    await cart.addToCart(orgAdmin, { lineType: "seats", courseId: seatCourse, quantity: 5 });
    // The first payment is confirmed after all: recorded, but the changed line stays.
    assert.equal(await check(admin().rpc("mark_checkout_paid", { p_checkout: first.checkoutId, p_pf_payment_id: `pf-hold-${run}` })), true);
    assert.deepEqual(await check(admin().from("cart_items").select("quantity").eq("user_id", orgAdmin.id)), [{ quantity: 10 }]);
  });

  test("cart: a line that can no longer be invoiced to the organisation can be invoiced to the person", async () => {
    const { orgAdmin } = await cartBuyer();
    await cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: await makeCourse() });
    const lostBuying = { ...orgAdmin, orgPermissions: [] };
    let line = (await cart.cartView(lostBuying, undefined)).lines[0];
    assert.match(line.issue ?? "", /no longer invoice this to the organisation/);
    assert.equal(line.canBillToSelf, true);
    await cart.updateCartLine(lostBuying, line.id, { billTo: "personal" });
    await assert.rejects(cart.updateCartLine(lostBuying, line.id, { billTo: "organisation" }), /can't be changed/);
    line = (await cart.cartView(lostBuying, undefined)).lines[0];
    assert.deepEqual([line.issue, line.capacity, line.canBillToSelf], [null, "personal", false]);
  });

  test("cart: a seat hold extension and a reinstatement for one course are separate lines", async () => {
    const { org, orgAdmin } = await cartBuyer();
    const course = await makeCourse();
    const { id: productId } = await check(admin().from("products").select("id").eq("course_id", course).single());
    const hold = (hold_action: string) => ({
      user_id: orgAdmin.id,
      line_type: "hold_extension" as const,
      product_id: productId,
      organisation_id: org,
      bill_to_organisation_id: org,
      hold_action,
    });
    await check(admin().from("cart_items").insert([hold("extend"), hold("reinstate")]).select("id"));
    const again = await admin().from("cart_items").insert(hold("extend"));
    assert.equal(again.error?.code, "23505", "Still one line per action");
  });

  test("cart: a signed-out visitor's full cart refuses another course", () => {
    const full = Array.from({ length: 20 }, () => crypto.randomUUID());
    assert.throws(() => cart.addToGuestCart(full, crypto.randomUUID()), /up to 20/);
    assert.throws(() => cart.addToGuestCart(full.slice(1), full[1]), /already in your cart/);
    assert.equal(cart.addToGuestCart(full.slice(1), crypto.randomUUID()).length, 20);
  });

  test("cart refusals: organisation lines stay with the organisation; only an admin who may buy can invoice to it", async () => {
    const { org, orgAdmin } = await cartBuyer();
    const learner = (await loadUser(await makePerson()))!;
    const noBuying = { ...orgAdmin, orgPermissions: [] };
    const course = await makeCourse();

    await cart.addToCart(learner, { lineType: "enrolment", courseId: course });
    const learnerLine = (await cart.cartView(learner, undefined)).lines[0];
    assert.equal(learnerLine.canChangeBillTo, false);
    await assert.rejects(cart.updateCartLine(learner, learnerLine.id, { billTo: "organisation" }), /can't be changed/);
    await assert.rejects(cart.addToCart(noBuying, { lineType: "seats", courseId: course, quantity: 1 }), /permission/);

    await cart.addToCart(orgAdmin, { lineType: "seats", courseId: course, quantity: 1 });
    await cart.addToCart(orgAdmin, { lineType: "enrolment", courseId: course });
    const lines = (await cart.cartView(orgAdmin, undefined)).lines;
    const seatLine = lines.find((line) => line.lineType === "seats")!;
    const { error } = await admin().from("cart_items").update({ bill_to_organisation_id: null }).eq("id", seatLine.id);
    assert.ok(error, "The database refuses seats invoiced to a person");

    // Lost buy_seats since: the course they set to the organisation now shows why it can't be paid.
    const since = (await cart.cartView(noBuying, undefined)).lines.find((line) => line.lineType === "enrolment")!;
    assert.equal(since.billToOrganisationId, org);
    assert.ok(since.issue, "The line says what's wrong");
    await assert.rejects(cart.checkoutCart(noBuying, { separate: false, capacity: "organisation" }, "http://localhost:3000"));
  });

  test("cart: a line that went stale is refused at checkout with its reason", async () => {
    const payerId = await makePerson();
    const person = (await loadUser(payerId))!;
    const course = await makeCourse();
    await cart.addToCart(person, { lineType: "enrolment", courseId: course });
    // Enrolled meanwhile, e.g. paid from another device or given a seat.
    await work(await paidOrder(payerId, course), new Date());
    const view = await cart.cartView(person, undefined);
    assert.match(view.lines[0].issue ?? "", /already/);
    await assert.rejects(cart.checkoutCart(person, { separate: true, capacity: "personal" }, "http://localhost:3000"), /already/);
  });

  test("a seat hold extension with no fee is done at once, with no payment; with a fee it goes in the cart", async () => {
    const { org, orgAdmin } = await cartBuyer();
    const course = await makeCourse();
    const seats = await priceLine(orgAdmin, { lineType: "seats", courseId: course, quantity: 2 });
    const order = (await checkout(orgAdmin.id, [seats.line], true)).orders[0];
    await work(order, new Date());
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString();
    await check(admin().from("seat_pools").update({ hold_until: soon }).eq("order_id", order.id));
    const saved = await check(admin().from("platform_settings").select("hold_extension_fee_cents").eq("id", 1).single());
    try {
      await check(admin().from("platform_settings").update({ hold_extension_fee_cents: 5000 }).eq("id", 1));
      await assert.rejects(freeHoldAction(orgAdmin, course, "extend"), /has a fee/);
      await check(admin().from("platform_settings").update({ hold_extension_fee_cents: 0 }).eq("id", 1));
      await assert.rejects(cart.addToCart(orgAdmin, { lineType: "hold_extension", courseId: course, holdAction: "extend" }), /no fee/);
      await freeHoldAction(orgAdmin, course, "extend");
    } finally {
      await check(admin().from("platform_settings").update({ hold_extension_fee_cents: saved.hold_extension_fee_cents }).eq("id", 1));
      const theirs = await check(admin().from("checkouts").select("id").eq("payer_user_id", orgAdmin.id));
      made.checkouts.push(...theirs.map((row) => row.id).filter((id) => !made.checkouts.includes(id)));
    }
    const pool = await check(admin().from("seat_pools").select("hold_until, organisation_id").eq("order_id", order.id).single());
    assert.equal(pool.organisation_id, org);
    assert.ok(pool.hold_until > soon, "The hold moved on");
    const free = await check(admin().from("orders").select("status, amount_cents, provision_status").eq("type", "hold_extension").eq("payer_user_id", orgAdmin.id));
    assert.deepEqual(free, [{ status: "paid", amount_cents: 0, provision_status: "complete" }]);
  });

  test("cart items nobody changed for 90 days are purged; newer ones stay", async () => {
    const person = (await loadUser(await makePerson()))!;
    const [old, fresh] = [await makeCourse(), await makeCourse()];
    await cart.addToCart(person, { lineType: "enrolment", courseId: old });
    await cart.addToCart(person, { lineType: "enrolment", courseId: fresh });
    const oldLine = (await cart.cartView(person, undefined)).lines.find((line) => line.href?.endsWith(String(made.courses.indexOf(old))))!;
    await check(admin().from("cart_items").update({ updated_at: new Date(Date.now() - 91 * 86_400_000).toISOString() }).eq("id", oldLine.id));
    assert.ok((await purgeStaleCartItems()) >= 1);
    const left = (await cart.cartView(person, undefined)).lines;
    assert.equal(left.length, 1);
    assert.notEqual(left[0].id, oldLine.id);
  });

  test("cart: a signed-out visitor's courses join their cart when they log in, once", async () => {
    const payerId = await makePerson();
    const course = await makeCourse();
    const product = await check(admin().from("products").select("id").eq("course_id", course).single());
    const person = (await loadUser(payerId))!;
    const cookie = cart.guestCartCookie([product.id]);
    const guest = await cart.cartView(null, cookie);
    assert.deepEqual(guest.lines.map((line) => [line.id, line.amountCents]), [[product.id, 10000]]);
    assert.equal(guest.signedIn, false);

    await cart.mergeGuestCart(person, cookie);
    await cart.mergeGuestCart(person, cookie);
    const view = await cart.cartView(person, undefined);
    assert.equal(view.lines.length, 1);
    assert.equal(view.lines[0].capacity, "personal");
    assert.equal(await cart.cartCount(person, undefined), 1);
    assert.deepEqual(cart.guestCartIds(cookie.replace(/.$/, (c) => (c === "A" ? "B" : "A"))), [], "An edited cookie holds nothing");
  });

  test("server instances share one Xero access token and only one refreshes it", async () => {
    await check(admin().from("xero_connections").update({ access_token_ciphertext: null, access_expires_at: null, refresh_locked_until: null }).eq("id", 1));
    fake.identityDelayMs = 300;
    // Several requests at once, as from several instances, with no usable token yet.
    await Promise.all(Array.from({ length: 4 }, (_, i) => upsertXeroContact(`Person ${i}`, `p${i}-${run}@example.test`)));
    assert.equal(callsTo("identity.xero.com").length, 1, "One refresh, not one per request");

    const row = await check(admin().from("xero_connections").select("*").eq("id", 1).single());
    assert.ok(row.access_token_ciphertext && row.access_expires_at, "The new access token is shared");
    assert.equal(row.refresh_locked_until, null, "The refresh lock is released");

    calls.length = 0;
    await upsertXeroContact("Later", `later-${run}@example.test`);
    assert.equal(callsTo("identity.xero.com").length, 0, "The shared token is reused");
  });
});
