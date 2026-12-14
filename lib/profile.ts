import { attachOrganisation, loadUser, loadUsers, type AppUser, type Role } from "./accounts";
import { userCourses, type UserCourse } from "./commerce";
import { decryptString, emailHash, encryptString, hashToken, normaliseEmail, randomToken } from "./crypto";
import { admin } from "./db";
import { emailChangedEmail, emailChangeEmail } from "./emails";
import { sendMail } from "./mailer";

const EMAIL_CHANGE_HOURS = 24;

const decryptOrEmpty = (value: unknown) => (typeof value === "string" && value ? decryptString(value) : "");

export type ProfileSeat = {
  id: string;
  name: string;
  email: string;
  courseTitle: string;
  status: string;
  invitedAt: string;
};

export type OrganisationDetails = {
  id: string;
  name: string;
  billingEmail: string;
  vatRegistered: boolean;
  vatNumber: string;
  admins: { id: string; name: string; email: string; emailConfirmed: boolean }[];
  seats: ProfileSeat[];
  /** Seats bought and not yet given to anyone, per course, from purchases still on hold. */
  unassigned: { courseTitle: string; seats: number }[];
};

/** Everything the profile page shows for the signed-in person, loaded only for the roles they hold. */
export async function loadProfile(user: AppUser) {
  const isAdmin = user.roles.includes("admin");
  const isClient = user.roles.includes("client");
  const isStudent = user.roles.includes("student");
  const [{ data: profile }, courses, organisation, notificationEmail] = await Promise.all([
    admin()
      .from("profiles")
      .select("hpcsa_number_ciphertext, nursing_number_ciphertext, pending_email_ciphertext, pending_email_expires_at")
      .eq("id", user.id)
      .maybeSingle(),
    isStudent ? userCourses(user.id) : Promise.resolve([] as UserCourse[]),
    isClient && user.organisationId ? organisationDetails(user.organisationId) : Promise.resolve(null),
    isAdmin ? loadNotificationEmail() : Promise.resolve(""),
  ]);
  const pendingExpires = profile?.pending_email_expires_at as string | null | undefined;
  const pendingLive = pendingExpires ? new Date(pendingExpires).getTime() > Date.now() : false;
  return {
    pendingEmail: pendingLive ? decryptOrEmpty(profile?.pending_email_ciphertext) : "",
    hpcsaNumber: decryptOrEmpty(profile?.hpcsa_number_ciphertext),
    nursingNumber: decryptOrEmpty(profile?.nursing_number_ciphertext),
    courses,
    organisation,
    notificationEmail,
  };
}

async function organisationDetails(orgId: string): Promise<OrganisationDetails | null> {
  const [{ data: org }, { data: members }, { data: pools }] = await Promise.all([
    admin().from("organisations").select("*").eq("id", orgId).maybeSingle(),
    admin().from("organisation_members").select("user_id").eq("organisation_id", orgId),
    admin().from("seat_pools").select("id, course_id, seats_left, hold_until").eq("organisation_id", orgId),
  ]);
  if (!org) return null;
  const poolIds = (pools ?? []).map((pool) => pool.id as string);
  const courseIds = [...new Set((pools ?? []).map((pool) => pool.course_id as string))];
  const [admins, { data: seats }, { data: courses }] = await Promise.all([
    loadUsers((members ?? []).map((row) => row.user_id as string)),
    poolIds.length
      ? admin()
          .from("seat_assignments")
          .select("id, course_id, name_ciphertext, email_ciphertext, status, invited_at")
          .in("seat_pool_id", poolIds)
          .in("status", ["invited", "accepted"])
          .order("invited_at", { ascending: false })
      : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    courseIds.length ? admin().from("courses").select("id, title").in("id", courseIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
  ]);
  const titles = new Map((courses ?? []).map((course) => [course.id as string, course.title as string]));
  const now = Date.now();
  const unassigned = new Map<string, number>();
  for (const pool of pools ?? []) {
    if (new Date(pool.hold_until as string).getTime() <= now) continue;
    const title = titles.get(pool.course_id as string) ?? "Course";
    unassigned.set(title, (unassigned.get(title) ?? 0) + (pool.seats_left as number));
  }
  return {
    id: org.id as string,
    name: org.name as string,
    billingEmail: decryptOrEmpty(org.billing_email_ciphertext),
    vatRegistered: Boolean(org.vat_registered),
    vatNumber: (org.vat_number as string | null) ?? "",
    admins: admins.map((person) => ({ id: person.id, name: person.name, email: person.email, emailConfirmed: person.emailConfirmed })),
    seats: (seats ?? []).map((seat) => ({
      id: seat.id as string,
      name: decryptOrEmpty(seat.name_ciphertext),
      email: decryptOrEmpty(seat.email_ciphertext),
      courseTitle: titles.get(seat.course_id as string) ?? "Course",
      status: seat.status as string,
      invitedAt: seat.invited_at as string,
    })),
    unassigned: [...unassigned].map(([courseTitle, count]) => ({ courseTitle, seats: count })).sort((a, b) => a.courseTitle.localeCompare(b.courseTitle)),
  };
}

// ---- Account ----

export async function saveName(user: AppUser, name: string): Promise<void> {
  const clean = name.trim();
  if (clean.length < 2) throw new Error("Enter your full name.");
  if (clean.length > 120) throw new Error("That name is too long.");
  const { error } = await admin().from("profiles").update({ name_ciphertext: encryptString(clean) }).eq("id", user.id);
  if (error) throw new Error(error.message);
}

/** Emails a confirmation link to the new address. The email only changes once that link is used. */
export async function requestEmailChange(user: AppUser, email: string, origin: string): Promise<string> {
  const next = normaliseEmail(email);
  if (next === normaliseEmail(user.email)) throw new Error("That is already your email address.");
  await assertEmailFree(next, user.id);
  const token = randomToken();
  const expires = new Date(Date.now() + EMAIL_CHANGE_HOURS * 3600 * 1000);
  const { error } = await admin()
    .from("profiles")
    .update({
      pending_email_ciphertext: encryptString(next),
      pending_email_hash: emailHash(next),
      pending_email_token_hash: hashToken(token),
      pending_email_expires_at: expires.toISOString(),
    })
    .eq("id", user.id);
  if (error) throw new Error(error.message);
  const url = `${(process.env.APP_URL || origin).replace(/\/$/, "")}/confirm-email?token=${token}`;
  await sendMail({ to: next, ...emailChangeEmail({ name: user.name, url, hours: EMAIL_CHANGE_HOURS, origin }) });
  return `We sent a link to ${next}. Your email changes once you open it (within ${EMAIL_CHANGE_HOURS} hours).`;
}

export async function cancelEmailChange(user: AppUser): Promise<void> {
  await admin()
    .from("profiles")
    .update({ pending_email_ciphertext: null, pending_email_hash: null, pending_email_token_hash: null, pending_email_expires_at: null })
    .eq("id", user.id);
}

/** Applies a pending email change from the link in the confirmation email. Works signed in or out. */
export async function confirmEmailChange(token: string, origin: string): Promise<{ email: string }> {
  const { data: profile } = await admin()
    .from("profiles")
    .select("id, email_ciphertext, pending_email_ciphertext, pending_email_expires_at")
    .eq("pending_email_token_hash", hashToken(token))
    .maybeSingle();
  if (!profile?.pending_email_ciphertext || !profile.pending_email_expires_at || new Date(profile.pending_email_expires_at as string).getTime() < Date.now()) {
    throw new Error("This link is invalid or has expired. Ask for a new one from your profile.");
  }
  const userId = profile.id as string;
  const previous = decryptString(profile.email_ciphertext as string);
  const next = decryptString(profile.pending_email_ciphertext as string);
  await assertEmailFree(next, userId);
  const updated = await admin().auth.admin.updateUserById(userId, { email: next, email_confirm: true });
  if (updated.error) throw new Error(updated.error.message);
  const { error } = await admin()
    .from("profiles")
    .update({
      email_ciphertext: encryptString(next),
      email_hash: emailHash(next),
      email_confirmed: true,
      pending_email_ciphertext: null,
      pending_email_hash: null,
      pending_email_token_hash: null,
      pending_email_expires_at: null,
    })
    .eq("id", userId);
  if (error) throw new Error(error.message);
  await admin().from("audit_log").insert({ actor_id: userId, action: "email_changed", detail: {} });
  // Tell the old address, so a change the person did not make does not go unnoticed.
  await sendMail({ to: previous, ...emailChangedEmail({ newEmail: next, origin }) }).catch((mailError) =>
    console.error("Email-changed notice failed", mailError),
  );
  return { email: next };
}

async function assertEmailFree(email: string, userId: string): Promise<void> {
  const { data } = await admin().from("profiles").select("id").eq("email_hash", emailHash(email)).maybeSingle();
  if (data && data.id !== userId) throw new Error("Another account already uses that email address.");
}

// ---- Roles ----

/** Adds the Student or Organisation role to the signed-in account. Admin is only given by another admin. */
export async function addRole(
  user: AppUser,
  role: Role,
  input: { organisationName?: string; billingEmail?: string },
): Promise<string> {
  if (role === "admin") throw new Error("Only another admin can make you an admin.");
  if (user.roles.includes(role)) throw new Error("You already have this portal.");
  if (role === "client") {
    const name = input.organisationName?.trim();
    if (!name) throw new Error("Enter your organisation's name.");
    if (!user.organisationId) await attachOrganisation(user.id, name);
  }
  const { error } = await admin().from("user_roles").insert({ user_id: user.id, role });
  if (error) throw new Error(error.message);
  if (role === "client" && input.billingEmail?.trim()) {
    const fresh = await loadUser(user.id);
    if (fresh?.organisationId) await updateOrganisation(fresh.organisationId, { billingEmail: input.billingEmail });
  }
  await admin().from("audit_log").insert({ actor_id: user.id, action: "role_added", detail: { role } });
  return role === "client" ? "Organisation portal added. Your organisation is set up." : "Student portal added.";
}

/** Removes the Student or Organisation role. The last organisation admin cannot leave. */
export async function removeRole(user: AppUser, role: Role): Promise<string> {
  if (role === "admin") throw new Error("Ask another admin to remove your admin role.");
  if (!user.roles.includes(role)) throw new Error("You do not have this portal.");
  if (user.roles.length < 2) throw new Error("Your account needs at least one portal.");
  if (role === "client" && user.organisationId) {
    const { data: members } = await admin().from("organisation_members").select("user_id").eq("organisation_id", user.organisationId);
    if ((members ?? []).length < 2) {
      throw new Error("You are your organisation's only admin. Add another admin before you leave.");
    }
    await admin().from("organisation_members").delete().eq("user_id", user.id);
  }
  const { error } = await admin().from("user_roles").delete().eq("user_id", user.id).eq("role", role);
  if (error) throw new Error(error.message);
  await admin().from("audit_log").insert({ actor_id: user.id, action: "role_removed", detail: { role } });
  return role === "client" ? "You left the organisation." : "Student portal removed. Your course records are kept.";
}

// ---- Student ----

const REGISTRATION_PATTERN = /^[A-Za-z0-9 /-]{0,30}$/;

export async function saveRegistration(user: AppUser, input: { hpcsaNumber: string; nursingNumber: string }): Promise<void> {
  if (!user.roles.includes("student")) throw new Error("Student portal only");
  const hpcsa = input.hpcsaNumber.trim().toUpperCase();
  const nursing = input.nursingNumber.trim().toUpperCase();
  if (!REGISTRATION_PATTERN.test(hpcsa) || !REGISTRATION_PATTERN.test(nursing)) {
    throw new Error("Registration numbers can only use letters, numbers, spaces, / and -.");
  }
  const { error } = await admin()
    .from("profiles")
    .update({
      hpcsa_number_ciphertext: hpcsa ? encryptString(hpcsa) : null,
      nursing_number_ciphertext: nursing ? encryptString(nursing) : null,
    })
    .eq("id", user.id);
  if (error) throw new Error(error.message);
}

// ---- Organisation ----

export async function saveOrganisation(
  user: AppUser,
  input: { name: string; billingEmail: string; vatRegistered: boolean; vatNumber: string },
): Promise<void> {
  if (!user.roles.includes("client") || !user.organisationId) throw new Error("Organisation portal only");
  await updateOrganisation(user.organisationId, input);
}

async function updateOrganisation(
  orgId: string,
  input: { name?: string; billingEmail?: string; vatRegistered?: boolean; vatNumber?: string },
): Promise<void> {
  const changes: Record<string, unknown> = {};
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (name.length < 2) throw new Error("Enter the organisation's name.");
    if (name.length > 150) throw new Error("That organisation name is too long.");
    changes.name = name;
  }
  if (input.billingEmail !== undefined) {
    const billing = input.billingEmail.trim();
    if (billing && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(billing)) throw new Error("Enter a valid billing email, or leave it empty.");
    const normal = billing ? normaliseEmail(billing) : "";
    changes.billing_email_ciphertext = normal ? encryptString(normal) : null;
    changes.billing_email_hash = normal ? emailHash(normal) : null;
  }
  if (input.vatRegistered !== undefined) {
    const vat = input.vatRegistered ? (input.vatNumber ?? "").replace(/\s+/g, "") : "";
    if (vat && !/^[A-Za-z0-9-]{1,30}$/.test(vat)) throw new Error("A VAT number can only use letters, numbers and -.");
    changes.vat_registered = input.vatRegistered;
    changes.vat_number = vat || null;
  }
  const { error } = await admin().from("organisations").update(changes).eq("id", orgId);
  if (error) throw new Error(error.message);
}

// ---- Admin ----

export async function loadNotificationEmail(): Promise<string> {
  const { data } = await admin().from("platform_settings").select("notification_email_ciphertext").eq("id", 1).maybeSingle();
  return decryptOrEmpty(data?.notification_email_ciphertext);
}

export async function saveNotificationEmail(user: AppUser, email: string): Promise<void> {
  if (!user.roles.includes("admin")) throw new Error("Admins only");
  const clean = email.trim();
  if (clean && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) throw new Error("Enter a valid email, or leave it empty to email every admin.");
  const { error } = await admin()
    .from("platform_settings")
    .update({ notification_email_ciphertext: clean ? encryptString(normaliseEmail(clean)) : null })
    .eq("id", 1);
  if (error) throw new Error(error.message);
}

/** Where system notifications go: the notification email when one is set, otherwise every admin. */
export async function systemNotificationRecipients(): Promise<string[]> {
  const configured = await loadNotificationEmail();
  if (configured) return [configured];
  const { data: roles } = await admin().from("user_roles").select("user_id").eq("role", "admin");
  const admins = await loadUsers((roles ?? []).map((row) => row.user_id as string));
  return admins.map((person) => person.email);
}
