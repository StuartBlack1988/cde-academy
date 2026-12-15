// Fills the admin Refunds tab with dummy refund requests, for looking at the UI.
//   node --env-file=.env.local --experimental-strip-types scripts/demo-refunds.ts           # (re)seed
//   node --env-file=.env.local --experimental-strip-types scripts/demo-refunds.ts --remove  # delete them
//
// A refund request needs an enrolment, and each person can hold one enrolment per
// course, so the script gives the test accounts (usernames starting test-) a dummy
// enrolment on courses they are not on yet. Real accounts are never touched. Everything hangs off orders tagged metadata.demo_refunds = true, so
// --remove finds it all. Running it again first removes the earlier dummy refunds. It
// uses its own tag so scripts/demo-orders.ts and demo-seats.ts never delete these.
//
// Kept away from the outside world, even if an admin presses Process refund:
// - Orders are paid, provision and invoice "complete", with no PayFast payment id and
//   no Xero invoice id: nothing is refunded through PayFast and no credit note is made.
// - Enrolments carry a fake TalentLMS user id (demo-refund-<username>), as in
//   demo-seats.ts, so the worker never creates TalentLMS users for them. The nightly
//   sync will report the open ones as failed re-enrolments until they are removed.
// No accounts are created and no email is sent.
//
// Needs the site's Supabase URL and service-role key. Accepts either
// NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY or SUPABASE_URL / SUPABASE_SECRET_KEY.

import { createClient } from "@supabase/supabase-js";
import { refuseIfLive } from "./live-guard.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;
if (!url || !key) {
  console.error("Set the Supabase URL and the service-role key");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
await refuseIfLive(db);
const DAY = 86_400_000;
const TAG = { demo_refunds: true };

function check<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();

async function removeDemoRefunds(): Promise<{ refunds: number; enrolments: number; orders: number }> {
  const orders = check(await db.from("orders").select("id").contains("metadata", TAG), "find dummy refund orders") as { id: string }[];
  const ids = orders.map((row) => row.id);
  if (ids.length === 0) return { refunds: 0, enrolments: 0, orders: 0 };
  const enrolments = check(await db.from("enrolments").select("id").in("order_id", ids), "find dummy enrolments") as { id: string }[];
  const enrolmentIds = enrolments.map((row) => row.id);
  const refunds = enrolmentIds.length
    ? (check(await db.from("refund_requests").delete().in("enrolment_id", enrolmentIds).select("id"), "delete dummy refunds") as unknown[])
    : [];
  if (enrolmentIds.length) check(await db.from("enrolments").delete().in("id", enrolmentIds), "delete dummy enrolments");
  check(await db.from("orders").delete().in("id", ids), "delete dummy refund orders");
  return { refunds: refunds.length, enrolments: enrolmentIds.length, orders: ids.length };
}

type Status = "requested" | "processing" | "processed" | "declined";
type Course = { id: string; title: string; individual_price_cents: number; access_months: number; refund_percent: number };

async function main() {
  const removed = await removeDemoRefunds();
  if (process.argv.includes("--remove")) {
    console.log(`Removed ${removed.refunds} dummy refunds, ${removed.enrolments} enrolments and ${removed.orders} orders.`);
    return;
  }

  const courses = check(
    await db.from("courses").select("id, title, individual_price_cents, access_months, refund_percent").order("title"),
    "courses",
  ) as Course[];
  // Only the accounts from scripts/test-accounts.ts: real people must never get dummy courses or refunds.
  const profiles = check(
    await db.from("profiles").select("id, username").like("username", "test-%").order("username"),
    "profiles",
  ) as { id: string; username: string }[];
  const taken = check(await db.from("enrolments").select("user_id, course_id"), "enrolments") as { user_id: string; course_id: string }[];
  if (courses.length === 0 || profiles.length === 0) {
    throw new Error("Need at least one course and the test accounts. Run scripts/test-accounts.ts first.");
  }

  // Person and course pairs with no enrolment yet, spread across people first.
  const used = new Set(taken.map((row) => `${row.user_id}:${row.course_id}`));
  const free: { profile: { id: string; username: string }; course: Course }[] = [];
  for (const course of courses) {
    for (const profile of profiles) {
      if (!used.has(`${profile.id}:${course.id}`)) free.push({ profile, course });
    }
  }

  // [status, days since the request, refund share of the price]
  const plan: [Status, number, number][] = [
    ["requested", 1, 1],
    ["requested", 2, 0.5],
    ["processing", 0, 1],
    ["processed", 6, 1],
    ["processed", 15, 0.75],
    ["declined", 9, 1],
    ["requested", 4, 1],
    ["declined", 22, 0.5],
  ];
  const count = Math.min(plan.length, free.length);
  if (count === 0) throw new Error("Every account is already enrolled on every course, so there is nowhere to hang a dummy refund. Nothing was changed.");

  let creditNo = 1;
  for (let index = 0; index < count; index++) {
    const [status, daysAgo, share] = plan[index];
    const { profile, course } = free[index];
    const paidDaysAgo = daysAgo + 10 + index;
    const order = check(
      await db
        .from("orders")
        .insert({
          payer_user_id: profile.id,
          course_id: course.id,
          type: "individual_enrolment",
          quantity: 1,
          unit_amount_cents: course.individual_price_cents,
          amount_cents: course.individual_price_cents,
          refund_percent: course.refund_percent,
          access_months: course.access_months,
          status: "paid",
          provision_status: "complete",
          invoice_status: "complete",
          metadata: TAG,
          created_at: at(-paidDaysAgo),
        })
        .select("id")
        .single(),
      "insert dummy order",
    ) as { id: string };
    const refunded = status === "processed";
    const enrolment = check(
      await db
        .from("enrolments")
        .insert({
          user_id: profile.id,
          course_id: course.id,
          order_id: order.id,
          source: "individual",
          access_starts_at: at(-paidDaysAgo),
          access_ends_at: at(course.access_months * 30 - paidDaysAgo),
          talentlms_user_id: `demo-refund-${profile.username}`,
          progress_percent: refunded ? 5 : 10 + index * 5,
          lms_access: refunded ? "revoked" : "open",
          revoke_reason: refunded ? "refunded" : null,
        })
        .select("id")
        .single(),
      "insert dummy enrolment",
    ) as { id: string };
    const amount = Math.round((course.individual_price_cents * course.refund_percent * share) / 100);
    check(
      await db.from("refund_requests").insert({
        payer_user_id: profile.id,
        enrolment_id: enrolment.id,
        amount_cents: amount,
        status,
        credit_status: refunded ? "complete" : "pending",
        xero_credit_note_id: refunded ? `CN-DEMO-${creditNo++}` : null,
        processing_started_at: status === "processing" ? at(0) : null,
        created_at: at(-daysAgo),
        resolved_at: refunded || status === "declined" ? at(-daysAgo + 1) : null,
      }),
      "insert dummy refund",
    );
    console.log(`  ${status.padEnd(10)} ${profile.username} · ${course.title}`);
  }

  console.log(`Removed ${removed.refunds} old dummy refunds. Added ${count}.`);
  if (count < plan.length) console.log(`Only ${count} person and course pairs were free, so ${plan.length - count} planned refunds were skipped.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
