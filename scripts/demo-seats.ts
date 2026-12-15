// Fills the Seats views (admin Seats tab, organisation Seats table, student My courses)
// with dummy seats, for looking at the UI.
//   node --env-file=.env.local --experimental-strip-types scripts/demo-seats.ts           # (re)seed
//   node --env-file=.env.local --experimental-strip-types scripts/demo-seats.ts --remove  # delete them
//
// Everything it writes hangs off orders tagged metadata.demo_seats = true (seat
// pools, their seat assignments, and enrolments), so --remove finds it all.
// Running it again first removes the earlier dummy seats. It uses a different tag
// from scripts/demo-orders.ts so the two never delete each other's rows.
//
// Kept away from the outside world:
// - Orders are paid with provision and invoice "complete" and no PayFast payment id,
//   so the worker never provisions or invoices them and no refund can be offered.
// - Open enrolments carry a fake TalentLMS user id, so the worker never creates
//   TalentLMS users for them.
// - Seat holders are existing student accounts; invited, cancelled and lapsed seats
//   use @example.com addresses. No accounts are created and no email is sent.
//
// Needs the site's Supabase URL, service-role key and FIELD_ENCRYPTION_KEY (the same
// key the site uses, or names and emails will not decrypt). Accepts either
// NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY or SUPABASE_URL / SUPABASE_SECRET_KEY.

import { createClient } from "@supabase/supabase-js";
import { decryptString, emailHash, encryptString, normaliseEmail } from "../lib/crypto.ts";
import { refuseIfLive } from "./live-guard.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY;
if (!url || !key || !process.env.FIELD_ENCRYPTION_KEY) {
  console.error("Set the Supabase URL, the service-role key and FIELD_ENCRYPTION_KEY");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
await refuseIfLive(db);
const DAY = 86_400_000;
const TAG = { demo_seats: true };

function check<T>(result: { data: T; error: { message: string } | null }, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();

async function removeDemoSeats(): Promise<{ orders: number; seats: number; enrolments: number }> {
  const orders = check(await db.from("orders").select("id").contains("metadata", TAG), "find dummy seat orders") as { id: string }[];
  const ids = orders.map((row) => row.id);
  if (ids.length === 0) return { orders: 0, seats: 0, enrolments: 0 };
  const pools = check(await db.from("seat_pools").select("id").in("order_id", ids), "find dummy pools") as { id: string }[];
  const poolIds = pools.map((pool) => pool.id);
  const seats = poolIds.length
    ? (check(await db.from("seat_assignments").select("id").in("seat_pool_id", poolIds), "count dummy seats") as unknown[]).length
    : 0;
  const enrolments = check(await db.from("enrolments").delete().in("order_id", ids).select("id"), "delete dummy enrolments") as unknown[];
  if (poolIds.length) check(await db.from("seat_pools").delete().in("id", poolIds), "delete dummy pools"); // seats cascade
  check(await db.from("orders").delete().in("id", ids), "delete dummy seat orders");
  return { orders: ids.length, seats, enrolments: enrolments.length };
}

type Profile = { id: string; username: string; name_ciphertext: string };
type Course = { id: string; title: string; seat_price_cents: number; individual_price_cents: number; access_months: number; refund_percent: number };

async function main() {
  // Refuse to write anything the site could not read back.
  const profiles = check(await db.from("profiles").select("id, username, name_ciphertext"), "profiles") as Profile[];
  if (profiles.length === 0) throw new Error("No profiles. Run scripts/test-accounts.ts first.");
  try {
    decryptString(profiles[0].name_ciphertext);
  } catch {
    throw new Error("FIELD_ENCRYPTION_KEY does not match this database. Nothing was changed.");
  }

  const removed = await removeDemoSeats();
  if (process.argv.includes("--remove")) {
    console.log(`Removed ${removed.seats} dummy seats, ${removed.enrolments} enrolments and ${removed.orders} orders.`);
    return;
  }

  const byName = new Map(profiles.map((profile) => [profile.username, profile]));
  const person = (username: string) => {
    const found = byName.get(username);
    if (!found) throw new Error(`Test account ${username} is missing. Run scripts/test-accounts.ts first.`);
    return found;
  };
  const courses = check(
    await db.from("courses").select("id, title, seat_price_cents, individual_price_cents, access_months, refund_percent").order("title"),
    "courses",
  ) as Course[];
  const foundation = courses.find((course) => /foundation/i.test(course.title)) ?? courses[0];
  const second = courses.find((course) => course.id !== foundation?.id) ?? foundation;
  if (!foundation) throw new Error("No courses.");

  const orgs = check(await db.from("organisations").select("id, name").order("name"), "organisations") as { id: string; name: string }[];
  const members = check(await db.from("organisation_members").select("user_id, organisation_id"), "members") as { user_id: string; organisation_id: string }[];
  const clinic = (letter: string) => {
    const org = orgs.find((row) => row.name === `Test Clinic ${letter}`);
    const payer = members.find((member) => member.organisation_id === org?.id);
    if (!org || !payer) throw new Error(`Test Clinic ${letter} or its organisation admin is missing. Run scripts/test-accounts.ts first.`);
    return { org, payer: payer.user_id };
  };

  type Seat =
    | { kind: "accepted"; username: string; progress: number; startedDaysAgo: number; endsInDays: number; revoke?: "time_ended" | "completed" }
    | { kind: "invited" | "cancelled" | "lapsed"; name: string; invitedDaysAgo: number };
  type Pool = { clinic: string; course: Course; extra: number; seats: Seat[] };

  const pools: Pool[] = [
    {
      clinic: "A",
      course: foundation,
      extra: 3,
      seats: [
        { kind: "accepted", username: "test-student", progress: 45, startedDaysAgo: 30, endsInDays: 60 },
        { kind: "invited", name: "Thandi Mokoena", invitedDaysAgo: 3 },
        { kind: "invited", name: "Pieter van Wyk", invitedDaysAgo: 9 },
        { kind: "cancelled", name: "Lerato Dlamini", invitedDaysAgo: 20 },
      ],
    },
    {
      clinic: "A",
      course: second,
      extra: 1,
      seats: [{ kind: "accepted", username: "test-client-student", progress: 100, startedDaysAgo: 25, endsInDays: 5, revoke: "completed" }],
    },
    {
      clinic: "B",
      course: foundation,
      extra: 2,
      seats: [
        { kind: "accepted", username: "test-admin-student", progress: 80, startedDaysAgo: 100, endsInDays: -8, revoke: "time_ended" },
        { kind: "lapsed", name: "Sipho Nkosi", invitedDaysAgo: 60 },
        { kind: "invited", name: "Ayesha Patel", invitedDaysAgo: 1 },
      ],
    },
    {
      clinic: "C",
      course: foundation,
      extra: 1,
      seats: [
        { kind: "accepted", username: "test-client-student", progress: 10, startedDaysAgo: 6, endsInDays: 84 },
        { kind: "invited", name: "Johan Botha", invitedDaysAgo: 4 },
      ],
    },
    {
      clinic: "D",
      course: foundation,
      extra: 1,
      seats: [
        { kind: "invited", name: "Nomsa Zulu", invitedDaysAgo: 2 },
        { kind: "lapsed", name: "Grace Naidoo", invitedDaysAgo: 45 },
      ],
    },
  ];

  let invoiceNo = 1;
  let seatCount = 0;
  let enrolmentCount = 0;
  for (const [index, plan] of pools.entries()) {
    const { org, payer } = clinic(plan.clinic);
    // Cancelled and lapsed seats went back into the pool.
    const held = plan.seats.filter((seat) => seat.kind === "accepted" || seat.kind === "invited").length;
    const purchased = plan.seats.length + plan.extra;
    const left = purchased - held;
    const order = check(
      await db
        .from("orders")
        .insert({
          payer_user_id: payer,
          organisation_id: org.id,
          course_id: plan.course.id,
          type: "seat_purchase",
          quantity: purchased,
          unit_amount_cents: plan.course.seat_price_cents,
          amount_cents: plan.course.seat_price_cents * purchased,
          refund_percent: plan.course.refund_percent,
          access_months: plan.course.access_months,
          status: "paid",
          xero_invoice_id: `INV-DEMO-SEATS-${invoiceNo++}`,
          provision_status: "complete",
          invoice_status: "complete",
          metadata: TAG,
          created_at: at(-120 + index),
        })
        .select("id")
        .single(),
      "insert seat order",
    ) as { id: string };
    const pool = check(
      await db
        .from("seat_pools")
        .insert({
          organisation_id: org.id,
          course_id: plan.course.id,
          order_id: order.id,
          seats_purchased: purchased,
          seats_left: left,
          access_months: plan.course.access_months,
          hold_until: at(240),
          created_at: at(-120 + index),
        })
        .select("id")
        .single(),
      "insert seat pool",
    ) as { id: string };

    for (const seat of plan.seats) {
      if (seat.kind === "accepted") {
        const learner = person(seat.username);
        const name = decryptString(learner.name_ciphertext);
        const { data: emailRow } = await db.from("profiles").select("email_ciphertext").eq("id", learner.id).single();
        const email = decryptString(emailRow?.email_ciphertext as string);
        check(
          await db.from("seat_assignments").insert({
            seat_pool_id: pool.id,
            course_id: plan.course.id,
            email_ciphertext: encryptString(email),
            email_hash: emailHash(email),
            name_ciphertext: encryptString(name),
            status: "accepted",
            user_id: learner.id,
            invited_at: at(-seat.startedDaysAgo - 2),
            accepted_at: at(-seat.startedDaysAgo),
          }),
          "insert accepted seat",
        );
        check(
          await db.from("enrolments").insert({
            user_id: learner.id,
            course_id: plan.course.id,
            organisation_id: org.id,
            order_id: order.id,
            source: "org_seat",
            access_starts_at: at(-seat.startedDaysAgo),
            access_ends_at: at(seat.endsInDays),
            completed_at: seat.revoke === "completed" ? at(-1) : null,
            talentlms_user_id: `demo-seat-${learner.username}`,
            progress_percent: seat.progress,
            lms_access: seat.revoke ? "revoked" : "open",
            revoke_reason: seat.revoke ?? null,
          }),
          `insert enrolment for ${seat.username}`,
        );
        enrolmentCount++;
      } else {
        const email = normaliseEmail(`${seat.name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`);
        check(
          await db.from("seat_assignments").insert({
            seat_pool_id: pool.id,
            course_id: plan.course.id,
            email_ciphertext: encryptString(email),
            email_hash: emailHash(email),
            name_ciphertext: encryptString(seat.name),
            status: seat.kind,
            invited_at: at(-seat.invitedDaysAgo),
          }),
          `insert ${seat.kind} seat`,
        );
      }
      seatCount++;
    }
  }

  // One course the student bought themselves, so My courses shows both kinds of seat.
  const buyer = person("test-admin-student");
  const individual = check(
    await db
      .from("orders")
      .insert({
        payer_user_id: buyer.id,
        course_id: second.id,
        type: "individual_enrolment",
        quantity: 1,
        unit_amount_cents: second.individual_price_cents,
        amount_cents: second.individual_price_cents,
        refund_percent: second.refund_percent,
        access_months: second.access_months,
        status: "paid",
        xero_invoice_id: `INV-DEMO-SEATS-${invoiceNo++}`,
        provision_status: "complete",
        invoice_status: "complete",
        metadata: TAG,
        created_at: at(-12),
      })
      .select("id")
      .single(),
    "insert individual order",
  ) as { id: string };
  check(
    await db.from("enrolments").insert({
      user_id: buyer.id,
      course_id: second.id,
      order_id: individual.id,
      source: "individual",
      access_starts_at: at(-12),
      access_ends_at: at(18),
      talentlms_user_id: `demo-seat-${buyer.username}`,
      progress_percent: 20,
      lms_access: "open",
    }),
    "insert individual enrolment",
  );
  enrolmentCount++;

  console.log(
    `Removed ${removed.seats} old dummy seats. Added ${seatCount} seats in ${pools.length} pools and ${enrolmentCount} enrolments (one bought individually).`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
