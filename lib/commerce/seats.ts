/** Seat invites: inviting learners to an organisation's seats and accepting them. */
import { addMonths, enrolledMessage } from "../access";
import { type AppUser, assertOrgPermission, createProfile, loadUser } from "../accounts";
import { decryptString, emailHash, encryptString, hashToken, normaliseEmail, randomToken } from "../crypto";
import { admin, must } from "../db";
import { noticeEmail, seatInviteEmail } from "../emails";
import { forLog, internal } from "../errors";
import { CONTACT_EMAIL } from "../legal";
import { sendMail } from "../mailer";
import { ensureLms } from "./provisioning";
import { courseById, type Enrolment, enrolmentFor, loadByEmail } from "./shared";

export async function inviteLearner(user: AppUser, input: { poolId: string; name: string; email: string }, origin: string) {
  assertOrgPermission(user, "invite_learners");
  if (!user.organisationId) throw new Error("Organisation portal only");
  const { data: pool } = await admin().from("seat_pools").select("*").eq("id", input.poolId).eq("organisation_id", user.organisationId).maybeSingle();
  if (!pool) throw new Error("Seat pool not found");
  if ((pool.seats_left as number) < 1) throw new Error("No seats left in this purchase");
  if (new Date(pool.hold_until as string).getTime() <= Date.now()) throw new Error("This seat purchase has lapsed");
  const email = normaliseEmail(input.email);
  // Details of someone's own course or another organisation's invite are not this organisation's
  // business (POPIA), so it only hears specifics about its own learners and invites.
  const notHere = `We can't reserve a seat on this course for that email address. Ask the person to contact ${CONTACT_EMAIL}.`;
  const existingUser = await loadByEmail(email);
  if (existingUser) {
    const enrolment = await enrolmentFor(existingUser.id, pool.course_id as string);
    if (enrolment) {
      if (enrolment.organisation_id !== user.organisationId) throw new Error(notHere);
      const ended = enrolment.lms_access === "revoked" || new Date(enrolment.access_ends_at).getTime() <= Date.now();
      await sendMail({
        to: user.email,
        ...noticeEmail({ subject: "That learner is already enrolled", heading: "Already enrolled", message: enrolledMessage(ended), origin }),
      }).catch((mailError) => console.error("Already-enrolled email failed", forLog(mailError)));
      throw new Error(enrolledMessage(enrolment.lms_access === "revoked"));
    }
  }
  const { data: openInvite } = await admin()
    .from("seat_assignments")
    .select("id, seat_pool_id")
    .eq("email_hash", emailHash(email))
    .eq("course_id", pool.course_id)
    .eq("status", "invited")
    .maybeSingle();
  if (openInvite) {
    const { data: invitePool } = await admin().from("seat_pools").select("organisation_id").eq("id", openInvite.seat_pool_id).maybeSingle();
    if (invitePool?.organisation_id !== user.organisationId) throw new Error(notHere);
    await sendMail({
      to: user.email,
      ...noticeEmail({
        subject: "That learner already has an invite",
        heading: "Already invited",
        message: "This person already has an open invite for the course. You can resend it from the People list.",
        origin,
      }),
    }).catch((mailError) => console.error("Already-invited email failed", forLog(mailError)));
    throw new Error("This person already has an invite for the course.");
  }
  // Take the seat in one statement, so two invites sent at once cannot both get the last seat.
  if (!(await reserveSeat(pool.id as string))) throw new Error("No seats left in this purchase");
  const token = randomToken();
  const { error } = await admin().from("seat_assignments").insert({
    seat_pool_id: pool.id,
    course_id: pool.course_id,
    email_ciphertext: encryptString(email),
    email_hash: emailHash(email),
    name_ciphertext: encryptString(input.name.trim()),
    token_hash: hashToken(token),
    status: "invited",
  });
  if (error) {
    await releaseSeats(pool.id as string, 1);
    if (error.code === "23505") throw new Error("This person already has an invite for the course.");
    throw internal(error);
  }
  await sendSeatInvite({
    email,
    learnerName: input.name.trim(),
    pool: pool as SeatPoolRow,
    token,
    hasAccount: Boolean(existingUser),
    origin,
  });
}

type SeatPoolRow = { id: string; organisation_id: string; course_id: string; hold_until: string; access_months: number };

async function sendSeatInvite(input: {
  email: string;
  learnerName: string;
  pool: SeatPoolRow;
  token: string;
  hasAccount: boolean;
  origin: string;
}): Promise<void> {
  const course = await courseById(input.pool.course_id);
  const { data: org } = await admin().from("organisations").select("name").eq("id", input.pool.organisation_id).maybeSingle();
  await sendMail({
    to: input.email,
    ...seatInviteEmail({
      learnerName: input.learnerName,
      courseTitle: course.title,
      organisation: (org?.name as string | undefined) ?? "Your organisation",
      link: `${input.origin}/accept?token=${input.token}`,
      hasAccount: input.hasAccount,
      acceptBy: input.pool.hold_until,
      accessMonths: input.pool.access_months,
      origin: input.origin,
    }),
  });
}

async function reserveSeat(poolId: string): Promise<boolean> {
  const { data, error } = await admin().rpc("reserve_seat", { p_pool: poolId });
  if (error) throw internal(error);
  return data === true;
}

export async function releaseSeats(poolId: string, count: number): Promise<void> {
  if (count < 1) return;
  const { error } = await admin().rpc("release_seats", { p_pool: poolId, p_count: count });
  if (error) throw internal(error);
}

export async function cancelInvite(user: AppUser, assignmentId: string): Promise<void> {
  assertOrgPermission(user, "invite_learners");
  if (!user.organisationId) throw new Error("Organisation portal only");
  const seat = await seatInOrg(assignmentId, user.organisationId);
  const notOpen = "Only an invite that has not been accepted can be cancelled";
  if (seat.status !== "invited") throw new Error(notOpen);
  // Only the request that actually cancels the invite gives the seat back.
  const { data: cancelled } = await admin()
    .from("seat_assignments")
    .update({ status: "cancelled", token_hash: null })
    .eq("id", assignmentId)
    .eq("status", "invited")
    .select("id");
  if (!cancelled?.length) throw new Error(notOpen);
  await releaseSeats(seat.seat_pool_id, 1);
}

export async function acceptSeat(input: {
  token: string;
  user: AppUser | null;
  username?: string;
  password?: string;
  origin: string;
}): Promise<{ email: string; lmsReady: boolean }> {
  const { data: seat } = await admin().from("seat_assignments").select("*").eq("token_hash", hashToken(input.token)).eq("status", "invited").maybeSingle();
  if (!seat) throw new Error("This invite is no longer valid");
  const { data: pool } = await admin().from("seat_pools").select("*").eq("id", seat.seat_pool_id).single();
  if (!pool || new Date(pool.hold_until as string).getTime() <= Date.now()) {
    const { data: lapsed } = await admin()
      .from("seat_assignments")
      .update({ status: "lapsed", token_hash: null })
      .eq("id", seat.id)
      .eq("status", "invited")
      .select("id");
    // Back in the pool, so the seat is usable if an admin extends the hold.
    if (pool && lapsed?.length) await releaseSeats(pool.id as string, lapsed.length);
    throw new Error("This seat expired before it was accepted");
  }
  const email = decryptString(seat.email_ciphertext as string);
  const name = decryptString(seat.name_ciphertext as string);
  let person = input.user;
  if (person && normaliseEmail(person.email) !== email) throw new Error("Log in with the invited email address");
  if (!person) {
    const existing = await loadByEmail(email);
    if (existing) throw new Error("Log in with your existing account to accept this seat");
    if (!input.username || !input.password) throw new Error("Choose a username and password");
    const created = await admin().auth.admin.createUser({
      email,
      password: input.password,
      email_confirm: true,
    });
    if (created.error || !created.data.user) throw new Error(created.error?.message ?? "Could not create the account");
    await createProfile(created.data.user.id, { username: input.username.trim().toLowerCase(), name, email, emailConfirmed: true }, ["student"]);
    person = await loadUser(created.data.user.id);
  }
  if (!person) throw new Error("Account not found");
  if (!person.roles.includes("student")) {
    await must(admin().from("user_roles").insert({ user_id: person.id, role: "student" }), "Could not accept the seat");
  }
  const already = await enrolmentFor(person.id, seat.course_id as string);
  if (already) throw new Error(enrolledMessage(already.lms_access === "revoked"));
  const now = new Date();
  const { data: enrolment, error } = await admin()
    .from("enrolments")
    .insert({
      user_id: person.id,
      course_id: seat.course_id,
      organisation_id: pool.organisation_id,
      order_id: pool.order_id,
      source: "org_seat",
      access_starts_at: now.toISOString(),
      access_ends_at: addMonths(now, pool.access_months as number).toISOString(),
    })
    .select("*")
    .single();
  if (error || !enrolment) throw internal(error, "Could not accept the seat");
  await must(
    admin()
      .from("seat_assignments")
      .update({ status: "accepted", user_id: person.id, accepted_at: now.toISOString(), token_hash: null })
      .eq("id", seat.id),
    "Could not accept the seat",
  );
  // The seat order's own status is about creating the pool, not this learner. If
  // TalentLMS fails here, the enrolment stays open without a TalentLMS user and
  // processQueues retries it (retryPendingLms).
  let lmsReady = true;
  try {
    await ensureLms(enrolment as Enrolment, email, name);
  } catch {
    lmsReady = false;
  }
  return { email, lmsReady };
}

export async function resendSeatInvite(user: AppUser, assignmentId: string, origin: string): Promise<void> {
  if (!user.organisationId && !user.roles.includes("admin")) throw new Error("Not allowed");
  const seat = user.organisationId ? await seatInOrg(assignmentId, user.organisationId) : await seatAny(assignmentId);
  if (seat.status !== "invited") throw new Error("That invite is not open");
  const token = randomToken();
  await must(admin().from("seat_assignments").update({ token_hash: hashToken(token) }).eq("id", seat.id), "Could not resend the invite");
  const email = decryptString(seat.email_ciphertext);
  const { data: pool } = await admin().from("seat_pools").select("*").eq("id", seat.seat_pool_id).single();
  if (!pool) throw new Error("Seat purchase not found");
  await sendSeatInvite({
    email,
    learnerName: decryptString(seat.name_ciphertext),
    pool: pool as SeatPoolRow,
    token,
    hasAccount: Boolean(await loadByEmail(email)),
    origin,
  });
}

async function seatInOrg(assignmentId: string, organisationId: string) {
  const seat = await seatAny(assignmentId);
  const { data: pool } = await admin().from("seat_pools").select("organisation_id").eq("id", seat.seat_pool_id).single();
  if (pool?.organisation_id !== organisationId) throw new Error("Seat not found");
  return seat;
}

async function seatAny(assignmentId: string) {
  const { data: seat } = await admin().from("seat_assignments").select("*").eq("id", assignmentId).maybeSingle();
  if (!seat) throw new Error("Seat not found");
  return seat as {
    id: string;
    seat_pool_id: string;
    status: string;
    email_ciphertext: string;
    name_ciphertext: string;
    course_id: string;
  };
}
