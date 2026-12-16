// Fills the admin Orders tab with dummy orders, for looking at the UI.
// Every order it writes is tagged metadata.demo = true. Running it again first
// deletes the earlier dummy orders, so it never piles up duplicates.
//   node --experimental-strip-types scripts/demo-orders.ts           # (re)seed
//   node --experimental-strip-types scripts/demo-orders.ts --remove  # delete them
//
// The background worker (processQueues) provisions and invoices any paid order
// whose provision_status or invoice_status isn't "complete", which would call
// TalentLMS and Xero for fake orders. So paid dummy orders are always
// complete/complete; the other states are shown with unpaid orders, which the
// worker ignores.
//
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, plus at least one
// profile (run create-admin or scripts/test-accounts.ts first) and one course.

import { createClient } from "@supabase/supabase-js";
import { deleteDemoOrders, insertDemoOrder } from "./demo-checkout.ts";
import { refuseIfLive } from "./live-guard.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
await refuseIfLive(db);

function check<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

type OrderType = "individual_enrolment" | "seat_purchase" | "individual_extension" | "org_extension";
type Status = "pending" | "paid" | "failed";
type Course = {
  id: string;
  individual_price_cents: number;
  seat_price_cents: number;
  extension_price_cents: number;
  access_months: number;
  refund_percent: number;
};

async function removeDemoOrders(): Promise<number> {
  const rows = check(await db.from("orders").select("id").contains("metadata", { demo: true }), "find dummy orders");
  const ids = (rows ?? []).map((row) => row.id as string);
  await deleteDemoOrders(db, ids);
  return ids.length;
}

async function main() {
  const removed = await removeDemoOrders();
  if (process.argv.includes("--remove")) {
    console.log(`Removed ${removed} dummy orders.`);
    return;
  }

  const courses = check(
    await db
      .from("courses")
      .select("id, individual_price_cents, seat_price_cents, extension_price_cents, access_months, refund_percent")
      .order("title"),
    "courses",
  ) as Course[];
  const profiles = check(await db.from("profiles").select("id").limit(20), "profiles") as { id: string }[];
  const members = check(
    await db.from("organisation_members").select("user_id, organisation_id"),
    "organisation members",
  ) as { user_id: string; organisation_id: string }[];
  if (courses.length === 0 || profiles.length === 0) {
    throw new Error("Need at least one course and one user. Run create-admin or scripts/test-accounts.ts first.");
  }

  // [type, payment status, provision, invoice, quantity or months, days ago]
  const plan: [OrderType, Status, "pending" | "complete" | "failed", "pending" | "complete" | "failed", number, number][] = [
    ["individual_enrolment", "paid", "complete", "complete", 1, 1],
    ["seat_purchase", "paid", "complete", "complete", 10, 2],
    ["individual_enrolment", "pending", "pending", "pending", 1, 2],
    ["individual_extension", "paid", "complete", "complete", 3, 4],
    ["seat_purchase", "failed", "pending", "pending", 25, 5],
    ["org_extension", "paid", "complete", "complete", 6, 8],
    ["individual_enrolment", "paid", "complete", "complete", 1, 11],
    ["individual_enrolment", "failed", "pending", "pending", 1, 13],
    ["seat_purchase", "paid", "complete", "complete", 5, 17],
    ["individual_extension", "pending", "pending", "pending", 1, 20],
    ["individual_enrolment", "paid", "complete", "complete", 1, 26],
    ["seat_purchase", "paid", "complete", "complete", 50, 34],
  ];

  let invoiceNo = 1000;
  const rows = plan.map(([type, status, provision, invoice, qty, daysAgo], i) => {
    const course = courses[i % courses.length];
    const orgType = type === "seat_purchase" || type === "org_extension";
    const member = orgType && members.length > 0 ? members[i % members.length] : null;
    const payer = member?.user_id ?? profiles[i % profiles.length].id;
    const unit =
      type === "individual_enrolment"
        ? course.individual_price_cents
        : type === "seat_purchase"
          ? course.seat_price_cents
          : course.extension_price_cents;
    const paid = status === "paid";
    return {
      payer_user_id: payer,
      organisation_id: member?.organisation_id ?? null,
      course_id: course.id,
      type,
      quantity: qty,
      unit_amount_cents: unit,
      amount_cents: unit * qty,
      refund_percent: course.refund_percent,
      access_months: type === "seat_purchase" || type === "individual_enrolment" ? course.access_months : null,
      status,
      pf_payment_id: paid ? `demo-${Date.now()}-${i}` : null,
      provision_status: provision,
      metadata: { demo: true, ...(type.endsWith("extension") ? { months: qty } : {}) },
      created_at: new Date(Date.now() - daysAgo * 86_400_000 - i * 3_600_000).toISOString(),
      invoice: { status: invoice, xeroInvoiceId: paid ? `INV-DEMO-${invoiceNo++}` : null },
    };
  });

  for (const { invoice, ...order } of rows) await insertDemoOrder(db, order, invoice);
  if (members.length === 0) console.log("No organisations found: seat orders were given no organisation.");
  console.log(`Removed ${removed} old dummy orders and added ${rows.length}.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
