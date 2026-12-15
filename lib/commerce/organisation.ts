/** The organisation portal and its progress report. */
import { canExtend, holdExtendableFrom, holdStage } from "../access";
import { type AppUser, assertOrgPermission, loadUsers } from "../accounts";
import { decryptString } from "../crypto";
import { admin } from "../db";
import { daysLeft, oldestSync, pace, type ProgressReport, type ReportRow, sortRows, summarise } from "../report";
import { liveLmsStatus, type LmsStatus } from "./admin";
import { PORTAL_TALENT_WAIT_MS } from "./learners";
import { type Course, coursesById, type Enrolment, settings, snapshot } from "./shared";

export async function clientPortal(user: AppUser) {
  if (!user.organisationId || !user.roles.includes("client")) throw new Error("Organisation portal only");
  const orgId = user.organisationId;
  const [{ data: org }, { data: members }, { data: courses }, { data: pools }, { data: orders }] = await Promise.all([
    admin().from("organisations").select("*").eq("id", orgId).single(),
    admin().from("organisation_members").select("user_id").eq("organisation_id", orgId),
    admin().from("courses").select("*").eq("published", true),
    admin().from("seat_pools").select("*").eq("organisation_id", orgId),
    admin().from("orders").select("*").eq("organisation_id", orgId).order("created_at", { ascending: false }),
  ]);
  const poolIds = (pools ?? []).map((pool) => pool.id as string);
  const [orgAdmins, { data: seats }, config] = await Promise.all([
    loadUsers((members ?? []).map((member) => member.user_id as string)),
    poolIds.length ? admin().from("seat_assignments").select("*").in("seat_pool_id", poolIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    settings(),
  ]);
  const admins = orgAdmins.map((person) => ({ id: person.id, name: person.name, username: person.username }));
  const courseMap = await coursesById(
    [...(pools ?? []).map((pool) => pool.course_id as string), ...(seats ?? []).map((seat) => seat.course_id as string)],
    (courses ?? []) as Course[],
  );
  const poolViews = (pools ?? []).map((pool) => ({
    id: pool.id as string,
    courseId: pool.course_id as string,
    courseTitle: (courseMap.get(pool.course_id as string) as Course).title,
    seatsPurchased: pool.seats_purchased as number,
    seatsLeft: pool.seats_left as number,
    holdUntil: pool.hold_until as string,
    accessMonths: pool.access_months as number,
  }));
  const now = Date.now();
  const onHold = poolViews.filter((pool) => new Date(pool.holdUntil).getTime() > now);
  const assigned = (seats ?? []).filter((seat) => seat.status === "invited" || seat.status === "accepted");
  const seatSummary = {
    purchased: poolViews.reduce((sum, pool) => sum + pool.seatsPurchased, 0),
    active: assigned.length,
    accepted: assigned.filter((seat) => seat.status === "accepted").length,
    waiting: assigned.filter((seat) => seat.status === "invited").length,
    unused: onHold.reduce((sum, pool) => sum + pool.seatsLeft, 0),
    lapsed: poolViews.filter((pool) => new Date(pool.holdUntil).getTime() <= now).reduce((sum, pool) => sum + pool.seatsLeft, 0),
  };
  // Where a new invite goes: per course, the purchase on hold that lapses first.
  const inviteTargets = [...new Set(onHold.map((pool) => pool.courseId))]
    .map((courseId) => {
      const open = onHold.filter((pool) => pool.courseId === courseId && pool.seatsLeft > 0).sort((a, b) => a.holdUntil.localeCompare(b.holdUntil));
      return open.length
        ? {
            poolId: open[0].id,
            courseTitle: open[0].courseTitle,
            seatsLeft: open.reduce((sum, pool) => sum + pool.seatsLeft, 0),
            holdUntil: open[0].holdUntil,
            accessMonths: open[0].accessMonths,
          }
        : null;
    })
    .filter((target): target is NonNullable<typeof target> => Boolean(target));
  const learnerIds = [...new Set((seats ?? []).filter((seat) => seat.user_id && seat.status === "accepted").map((seat) => seat.user_id as string))];
  const { data: learnerEnrolments } = learnerIds.length
    ? await admin().from("enrolments").select("*").in("user_id", learnerIds)
    : { data: [] };
  const enrolmentOf = new Map(((learnerEnrolments ?? []) as Enrolment[]).map((row) => [`${row.user_id}:${row.course_id}`, row]));
  const takenUp = (seats ?? [])
    .map((seat) => (seat.user_id && seat.status === "accepted" ? enrolmentOf.get(`${seat.user_id}:${seat.course_id}`) : undefined))
    .filter((row): row is Enrolment => Boolean(row));
  const live = await liveLmsStatus(takenUp, courseMap, PORTAL_TALENT_WAIT_MS);
  const people = await Promise.all(
    (seats ?? []).map(async (seat) => {
      let progress: number | null = null;
      let accessEndsAt: string | null = null;
      let lmsAccess: string | null = null;
      let enrolmentId: string | null = null;
      let lms: LmsStatus = "inactive";
      let canExtendSeat = false;
      const row = seat.user_id && seat.status === "accepted" ? enrolmentOf.get(`${seat.user_id}:${seat.course_id}`) : undefined;
      if (row) {
        const status = live.get(row.id);
        progress = status?.progress ?? row.progress_percent;
        lms = status?.lms ?? "unknown";
        canExtendSeat = canExtend(snapshot(row, false));
        accessEndsAt = row.access_ends_at;
        lmsAccess = row.revoke_reason ?? row.lms_access;
        enrolmentId = row.id;
      }
      const course = courseMap.get(seat.course_id as string) as Course;
      return {
        id: seat.id as string,
        name: decryptString(seat.name_ciphertext as string),
        email: decryptString(seat.email_ciphertext as string),
        status: seat.status as string,
        courseTitle: course.title,
        courseSlug: course.slug,
        progress,
        accessEndsAt,
        lmsAccess,
        enrolmentId,
        lms,
        canExtend: canExtendSeat,
        invitedAt: seat.invited_at as string,
        extensionPriceCents: course.extension_price_cents,
        lapsedExtensionFeeCents: config.lapsed_extension_fee_cents,
        additionalMonths: course.additional_months,
      };
    }),
  );
  people.sort((a, b) => b.invitedAt.localeCompare(a.invitedAt));
  // Per course: the seats nobody has taken up yet (unassigned, or invited and not accepted). One extension covers them all.
  const waitingIn = new Map<string, number>();
  for (const seat of seats ?? []) if (seat.status === "invited") waitingIn.set(seat.seat_pool_id as string, (waitingIn.get(seat.seat_pool_id as string) ?? 0) + 1);
  const holds = [...new Set(poolViews.map((pool) => pool.courseId))]
    .map((courseId) => {
      const held = poolViews.filter((pool) => pool.courseId === courseId && pool.seatsLeft + (waitingIn.get(pool.id) ?? 0) > 0);
      if (held.length === 0) return null;
      const dates = held.map((pool) => pool.holdUntil).sort();
      const at = new Date(now);
      const seatsIn = (pools: typeof held) => pools.reduce((sum, pool) => sum + pool.seatsLeft + (waitingIn.get(pool.id) ?? 0), 0);
      const inStage = (stage: string) => held.filter((pool) => holdStage(new Date(pool.holdUntil), at) === stage);
      const early = inStage("early").map((pool) => pool.holdUntil).sort();
      return {
        /** Seats in holds within their last month: the Extend button. */
        extendSeats: seatsIn(inStage("extendable")),
        /** Seats in lapsed holds: the Reinstate button (reinstated from today). */
        reinstateSeats: seatsIn(inStage("lapsed")),
        /** When Extend becomes available, if no hold is in its last month yet. */
        extendFrom: early.length ? holdExtendableFrom(new Date(early[0])).toISOString() : null,
        courseId,
        courseTitle: held[0].courseTitle,
        unused: held.reduce((sum, pool) => sum + pool.seatsLeft, 0),
        waiting: held.reduce((sum, pool) => sum + (waitingIn.get(pool.id) ?? 0), 0),
        firstHoldUntil: dates[0],
        lastHoldUntil: dates[dates.length - 1],
        lapsed: dates[dates.length - 1] <= new Date(now).toISOString(),
      };
    })
    .filter((hold): hold is NonNullable<typeof hold> => Boolean(hold))
    .sort((a, b) => a.firstHoldUntil.localeCompare(b.firstHoldUntil));
  return {
    name: user.name,
    roles: user.roles,
    organisation: {
      name: org?.name as string,
      billingEmail: org?.billing_email_ciphertext ? decryptString(org.billing_email_ciphertext as string) : "",
    },
    admins,
    courses: ((courses ?? []) as Course[]).map((course) => ({
      slug: course.slug,
      title: course.title,
      seatPriceCents: course.seat_price_cents,
      extensionPriceCents: course.extension_price_cents,
    })),
    pools: poolViews,
    holds,
    holdExtension: { feeCents: config.hold_extension_fee_cents, reinstatementFeeCents: config.hold_reinstatement_fee_cents, months: config.hold_extension_months },
    seatSummary,
    inviteTargets,
    people,
    orders: (orders ?? []).map((order) => ({
      id: order.id as string,
      type: order.type as string,
      amountCents: order.amount_cents as number,
      status: order.status as string,
      provisionStatus: order.provision_status as string,
      invoiceStatus: order.invoice_status as string,
      payerId: order.payer_user_id as string,
    })),
  };
}

/**
 * The organisation's learners who hold an active seat (access still open), with progress,
 * time left including extensions, and when the progress was last read from TalentLMS.
 */
export async function clientReport(user: AppUser): Promise<ProgressReport> {
  assertOrgPermission(user, "view_reports");
  if (!user.organisationId) throw new Error("Organisation portal only");
  const orgId = user.organisationId;
  const [{ data: org }, { data: pools }] = await Promise.all([
    admin().from("organisations").select("name").eq("id", orgId).single(),
    admin().from("seat_pools").select("id").eq("organisation_id", orgId),
  ]);
  const poolIds = (pools ?? []).map((pool) => pool.id as string);
  const { data: seats } = poolIds.length
    ? await admin().from("seat_assignments").select("*").in("seat_pool_id", poolIds).eq("status", "accepted")
    : { data: [] as Record<string, unknown>[] };
  const learnerIds = [...new Set((seats ?? []).map((seat) => seat.user_id as string | null).filter((id): id is string => Boolean(id)))];
  const { data: enrolments } = learnerIds.length
    ? await admin().from("enrolments").select("*").in("user_id", learnerIds).eq("organisation_id", orgId).eq("lms_access", "open")
    : { data: [] };
  const open = (enrolments ?? []) as Enrolment[];
  const seatOf = new Map((seats ?? []).map((seat) => [`${seat.user_id}:${seat.course_id}`, seat]));
  const active = open.filter((row) => seatOf.has(`${row.user_id}:${row.course_id}`));

  const [courses, { data: extensions }] = await Promise.all([
    coursesById(active.map((row) => row.course_id)),
    active.length
      ? admin().from("enrolment_extensions").select("enrolment_id, months").in("enrolment_id", active.map((row) => row.id))
      : Promise.resolve({ data: [] as { enrolment_id: string; months: number }[] }),
  ]);
  const live = await liveLmsStatus(active, courses, PORTAL_TALENT_WAIT_MS);
  const now = new Date();
  const rows: ReportRow[] = active.map((row) => {
    const seat = seatOf.get(`${row.user_id}:${row.course_id}`) as Record<string, unknown>;
    const status = live.get(row.id);
    const progress = status?.progress ?? row.progress_percent;
    const ext = (extensions ?? []).filter((item) => item.enrolment_id === row.id);
    const startedAt = new Date(row.access_starts_at);
    const endsAt = new Date(row.access_ends_at);
    const completed = Boolean(row.completed_at);
    return {
      enrolmentId: row.id,
      name: decryptString(seat.name_ciphertext as string),
      email: decryptString(seat.email_ciphertext as string),
      courseTitle: (courses.get(row.course_id) as Course).title,
      startedAt: row.access_starts_at,
      accessEndsAt: row.access_ends_at,
      progress,
      completed,
      daysLeft: daysLeft(endsAt, now),
      extensions: ext.length,
      extensionMonths: ext.reduce((sum, item) => sum + (item.months as number), 0),
      pace: pace({ startedAt, accessEndsAt: endsAt, progress, completed, now }),
      syncedAt: status?.live ? now.toISOString() : row.progress_synced_at,
    };
  });
  const sorted = sortRows(rows);
  return {
    organisation: (org?.name as string) ?? "",
    generatedAt: now.toISOString(),
    dataAsOf: oldestSync(sorted),
    missingSync: sorted.some((row) => !row.syncedAt),
    rows: sorted,
    summary: summarise(sorted),
  };
}
