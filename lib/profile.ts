import { holdFeeProblem } from "./access";
import { assertOrgPermission, attachOrganisation, loadMfaRoles, loadUser, loadUsers, ROLES, type AppUser, type Role } from "./accounts";
import { orgMembers, ownsDownloads, permissionsOnlyHeldBy, revokeEnrolment, revokeEntitlements, userCourses, type Enrolment, type UserCourse } from "./commerce";
import { DEFAULT_NEW_ADMIN_PERMISSIONS, coverageProblem, orgPermissionInfo, type OrgPermission } from "./org-permissions";
import { decryptString, emailHash, encryptString, hashToken, normaliseEmail, randomToken } from "./crypto";
import { admin, logIfFailed, must, type TableUpdate } from "./db";
import { forLog, internal } from "./errors";
import { accountDeletedEmail, emailChangedEmail, emailChangeEmail, rolesAddedEmail } from "./emails";
import { sendMail } from "./mailer";

const EMAIL_CHANGE_HOURS = 24;

const decryptOrEmpty = (value: unknown) => (typeof value === "string" && value ? decryptString(value) : "");

export type OrganisationDetails = {
  id: string;
  name: string;
  billingEmail: string;
  vatRegistered: boolean;
  vatNumber: string;
  admins: { id: string; name: string; email: string; emailConfirmed: boolean; permissions: OrgPermission[] }[];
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
  // Seats are managed in the Organisation portal, not here.
  const [{ data: org }, members] = await Promise.all([admin().from("organisations").select("*").eq("id", orgId).maybeSingle(), orgMembers(orgId)]);
  if (!org) return null;
  const admins = await loadUsers(members.map((member) => member.userId));
  return {
    id: org.id as string,
    name: org.name as string,
    billingEmail: decryptOrEmpty(org.billing_email_ciphertext),
    vatRegistered: Boolean(org.vat_registered),
    vatNumber: (org.vat_number as string | null) ?? "",
    admins: admins.map((person) => ({
      id: person.id,
      name: person.name,
      email: person.email,
      emailConfirmed: person.emailConfirmed,
      permissions: members.find((member) => member.userId === person.id)?.permissions ?? [],
    })),
  };
}

// ---- Account ----

export async function saveName(user: AppUser, name: string): Promise<void> {
  const clean = name.trim();
  if (clean.length < 2) throw new Error("Enter your full name.");
  if (clean.length > 120) throw new Error("That name is too long.");
  const { error } = await admin().from("profiles").update({ name_ciphertext: encryptString(clean) }).eq("id", user.id);
  if (error) throw internal(error);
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
  if (error) throw internal(error);
  const url = `${(process.env.APP_URL || origin).replace(/\/$/, "")}/confirm-email?token=${token}`;
  await sendMail({ to: next, ...emailChangeEmail({ name: user.name, url, hours: EMAIL_CHANGE_HOURS, origin }) });
  return `We sent a link to ${next}. Your email changes once you open it (within ${EMAIL_CHANGE_HOURS} hours).`;
}

export async function cancelEmailChange(user: AppUser): Promise<void> {
  await must(
    admin()
      .from("profiles")
      .update({ pending_email_ciphertext: null, pending_email_hash: null, pending_email_token_hash: null, pending_email_expires_at: null })
      .eq("id", user.id),
    "Could not cancel the email change",
  );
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
  if (updated.error) throw internal(updated.error);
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
  if (error) throw internal(error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: userId, action: "email_changed", detail: {} }), "Audit log");
  // Tell the old address, so a change the person did not make does not go unnoticed.
  await sendMail({ to: previous, ...emailChangedEmail({ newEmail: next, origin }) }).catch((mailError) =>
    console.error("Email-changed notice failed", forLog(mailError)),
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
  if (error) throw internal(error);
  if (role === "client" && input.billingEmail?.trim()) {
    const fresh = await loadUser(user.id);
    if (fresh?.organisationId) await updateOrganisation(fresh.organisationId, { billingEmail: input.billingEmail });
  }
  await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "role_added", detail: { role } }), "Audit log");
  return role === "client" ? "Organisation portal added. Your organisation is set up." : "Student portal added.";
}

/** Removes the Student or Organisation role. The last organisation admin cannot leave. */
export async function removeRole(user: AppUser, role: Role): Promise<string> {
  if (role === "admin") throw new Error("Ask another admin to remove your admin role.");
  if (!user.roles.includes(role)) throw new Error("You do not have this portal.");
  if (user.roles.length < 2) throw new Error("Your account needs at least one portal.");
  if (role === "client" && user.organisationId) {
    const members = await orgMembers(user.organisationId);
    if (members.length < 2) {
      throw new Error("You are your organisation's only admin. Add another admin before you leave.");
    }
    const unique = permissionsOnlyHeldBy(members, user.id);
    if (coverageProblem(members, { userId: user.id, permissions: null })) {
      throw new Error(`You are the only admin with ${listPermissions(unique)}. Give ${unique.length === 1 ? "it" : "them"} to another admin before you leave.`);
    }
    await must(admin().from("organisation_members").delete().eq("user_id", user.id), "Could not leave the organisation");
  }
  const { error } = await admin().from("user_roles").delete().eq("user_id", user.id).eq("role", role);
  if (error) throw internal(error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "role_removed", detail: { role } }), "Audit log");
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
  if (error) throw internal(error);
}

// ---- Organisation ----

export async function saveOrganisation(
  user: AppUser,
  input: { name: string; billingEmail: string; vatRegistered: boolean; vatNumber: string },
): Promise<void> {
  assertOrgPermission(user, "org_settings");
  await updateOrganisation(user.organisationId as string, input);
}

async function updateOrganisation(
  orgId: string,
  input: { name?: string; billingEmail?: string; vatRegistered?: boolean; vatNumber?: string },
): Promise<void> {
  const changes: TableUpdate<"organisations"> = {};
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
  if (error) throw internal(error);
}

// ---- Admin ----

/** Everyone with the platform Admin role. */
export async function platformAdmins(): Promise<{ id: string; name: string; email: string; emailConfirmed: boolean }[]> {
  const { data: roles } = await admin().from("user_roles").select("user_id").eq("role", "admin");
  const people = await loadUsers((roles ?? []).map((row) => row.user_id as string));
  return people
    .filter((person) => !person.deleted)
    .map((person) => ({ id: person.id, name: person.name, email: person.email, emailConfirmed: person.emailConfirmed }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export type PlatformSettingsView = {
  seatHoldMonths: number;
  holdExtensionFeeCents: number;
  holdReinstatementFeeCents: number;
  holdExtensionMonths: number;
  lapsedExtensionFeeCents: number;
  clearingCode: string;
  bankCode: string;
  xeroConnected: boolean;
  paysTax: boolean;
  salesTaxType: string;
  taxRates: { name: string; taxType: string }[];
};

/** Site-wide settings shown in the admin section of the profile. */
export async function loadPlatformSettings(): Promise<PlatformSettingsView> {
  const [{ data: settings }, { data: xero }] = await Promise.all([
    admin().from("platform_settings").select("seat_hold_months, hold_extension_fee_cents, hold_reinstatement_fee_cents, hold_extension_months, lapsed_extension_fee_cents, xero_clearing_account_code, xero_bank_account_code").eq("id", 1).maybeSingle(),
    admin().from("xero_connections").select("pays_tax, sales_tax_type, tax_rates").eq("id", 1).maybeSingle(),
  ]);
  return {
    seatHoldMonths: (settings?.seat_hold_months as number | undefined) ?? 0,
    holdExtensionFeeCents: (settings?.hold_extension_fee_cents as number | undefined) ?? 0,
    holdReinstatementFeeCents: (settings?.hold_reinstatement_fee_cents as number | undefined) ?? 0,
    holdExtensionMonths: (settings?.hold_extension_months as number | undefined) ?? 3,
    lapsedExtensionFeeCents: (settings?.lapsed_extension_fee_cents as number | undefined) ?? 0,
    clearingCode: (settings?.xero_clearing_account_code as string | null | undefined) ?? "",
    bankCode: (settings?.xero_bank_account_code as string | null | undefined) ?? "",
    xeroConnected: Boolean(xero),
    paysTax: Boolean(xero?.pays_tax),
    salesTaxType: (xero?.sales_tax_type as string | null | undefined) ?? "",
    taxRates: Array.isArray(xero?.tax_rates) ? (xero.tax_rates as { name: string; taxType: string }[]) : [],
  };
}

export async function savePlatformSettings(
  user: AppUser,
  input: { seatHoldMonths: number; holdExtensionFeeCents: number; holdReinstatementFeeCents: number; holdExtensionMonths: number; lapsedExtensionFeeCents: number; clearingCode: string; bankCode?: string; salesTaxType?: string },
): Promise<void> {
  if (!user.roles.includes("admin")) throw new Error("Admins only");
  if (!Number.isInteger(input.seatHoldMonths) || input.seatHoldMonths < 1 || input.seatHoldMonths > 60) {
    throw new Error("Enter a seat hold from 1 to 60 months.");
  }
  const feeProblem = holdFeeProblem(input.holdExtensionFeeCents);
  if (feeProblem) throw new Error(feeProblem);
  const reinstateProblem = holdFeeProblem(input.holdReinstatementFeeCents);
  if (reinstateProblem) throw new Error(`Reinstatement fee: ${reinstateProblem}`);
  const lapsedProblem = holdFeeProblem(input.lapsedExtensionFeeCents);
  if (lapsedProblem) throw new Error(`Lapsed extension fee: ${lapsedProblem}`);
  if (!Number.isInteger(input.holdExtensionMonths) || input.holdExtensionMonths < 1 || input.holdExtensionMonths > 24) {
    throw new Error("A hold extension adds 1 to 24 months.");
  }
  const code = input.clearingCode.trim();
  if (code && !/^[A-Za-z0-9-]{1,20}$/.test(code)) throw new Error("Enter the Xero account code for Payfast clearing, e.g. 610.");
  const bank = (input.bankCode ?? "").trim();
  if (bank && !/^[A-Za-z0-9-]{1,20}$/.test(bank)) throw new Error("Enter the Xero account code of your bank account, e.g. 090.");
  const { error } = await admin().from("platform_settings").update({
      seat_hold_months: input.seatHoldMonths,
      hold_extension_fee_cents: input.holdExtensionFeeCents,
      hold_reinstatement_fee_cents: input.holdReinstatementFeeCents,
      hold_extension_months: input.holdExtensionMonths,
      lapsed_extension_fee_cents: input.lapsedExtensionFeeCents,
      xero_clearing_account_code: code,
      ...(input.bankCode !== undefined ? { xero_bank_account_code: bank } : {}),
    }).eq("id", 1);
  if (error) throw internal(error);
  if (input.salesTaxType) await must(admin().from("xero_connections").update({ sales_tax_type: input.salesTaxType }).eq("id", 1), "Could not save the tax type");
  await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "platform_settings", detail: { seatHoldMonths: input.seatHoldMonths, holdExtensionFeeCents: input.holdExtensionFeeCents, holdReinstatementFeeCents: input.holdReinstatementFeeCents, holdExtensionMonths: input.holdExtensionMonths, lapsedExtensionFeeCents: input.lapsedExtensionFeeCents, clearingCode: code, bankCode: bank, salesTaxType: input.salesTaxType ?? null } }), "Audit log");
}

/** Registered people who aren't admins yet, for the "Add an existing user" picker. */
export async function adminCandidates(): Promise<{ id: string; name: string; email: string; username: string }[]> {
  const [{ data: profiles }, { data: admins }] = await Promise.all([
    admin().from("profiles").select("id").is("deleted_at", null).limit(5000),
    admin().from("user_roles").select("user_id").eq("role", "admin"),
  ]);
  const adminIds = new Set((admins ?? []).map((row) => row.user_id as string));
  const people = await loadUsers((profiles ?? []).map((row) => row.id as string).filter((id) => !adminIds.has(id)));
  return people
    .filter((person) => !person.deleted)
    .map((person) => ({ id: person.id, name: person.name, email: person.email, username: person.username }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Gives an existing account the Admin role and emails them. */
export async function grantAdmin(actor: AppUser, userId: string, origin: string): Promise<string> {
  if (!actor.roles.includes("admin")) throw new Error("Admins only");
  const person = await loadUser(userId);
  if (!person || person.deleted) throw new Error("That user was not found.");
  if (person.roles.includes("admin")) throw new Error(`${person.name} is already an admin.`);
  const { error } = await admin().from("user_roles").insert({ user_id: person.id, role: "admin" });
  if (error) throw internal(error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: actor.id, action: "admin_granted", detail: { userId: person.id } }), "Audit log");
  await sendMail({ to: person.email, ...rolesAddedEmail({ roles: ["admin"], username: person.username, origin }) });
  return `${person.name} is now an admin and has been emailed.`;
}

/**
 * Chooses which roles need two-step sign-in. Turning it on for a role means everyone with it sets up an
 * authenticator app the next time they open that portal; turning it off lets the role in with a password.
 */
export async function saveMfaRoles(user: AppUser, roles: Role[]): Promise<string> {
  if (!user.roles.includes("admin")) throw new Error("Admins only");
  const chosen = ROLES.filter((role) => roles.includes(role));
  const before = await loadMfaRoles();
  const { error } = await admin().from("platform_settings").update({ mfa_roles: chosen }).eq("id", 1);
  if (error) throw internal(error, "Could not save the two-step sign-in settings");
  await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "mfa_roles", detail: { before, after: chosen } }), "Audit log");
  return chosen.length === 0 ? "Two-step sign-in is off for every portal." : "Two-step sign-in settings saved.";
}

/** Removes someone's authenticator app (lost phone). They set up a new one when they next open a portal that needs it. */
export async function resetMfa(actor: AppUser, userId: string): Promise<string> {
  if (!actor.roles.includes("admin")) throw new Error("Admins only");
  if (actor.id === userId) throw new Error("Ask another admin to reset your two-step sign-in.");
  const person = await loadUser(userId);
  if (!person || person.deleted) throw new Error("That user was not found.");
  const { data, error } = await admin().auth.admin.mfa.listFactors({ userId });
  if (error) throw internal(error, "Could not read their sign-in methods");
  for (const factor of data?.factors ?? []) {
    const removed = await admin().auth.admin.mfa.deleteFactor({ userId, id: factor.id });
    if (removed.error) throw internal(removed.error, "Could not reset their two-step sign-in");
  }
  await logIfFailed(admin().from("audit_log").insert({ actor_id: actor.id, action: "mfa_reset", detail: { userId } }), "Audit log");
  return `${person.name}'s two-step sign-in was reset. They set up a new authenticator app the next time they open a portal that needs one.`;
}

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
  if (error) throw internal(error);
}

/** Where system notifications go: the notification email when one is set, otherwise every admin. */
export async function systemNotificationRecipients(): Promise<string[]> {
  const configured = await loadNotificationEmail();
  if (configured) return [configured];
  const { data: roles } = await admin().from("user_roles").select("user_id").eq("role", "admin");
  const admins = await loadUsers((roles ?? []).map((row) => row.user_id as string));
  return admins.map((person) => person.email);
}

// ---- Deleting an account ----

export type DeletionCheck = {
  /** Why the account can't be deleted right now, or null if it can. */
  blocked: string | null;
  /** Consequences to show before the person confirms. */
  warnings: string[];
  /**
   * Organisation permissions to pass on before leaving: to one of the other admins, or to
   * a newly invited one. Null when there is nothing to hand over.
   */
  handoff: { permissions: OrgPermission[]; candidates: { id: string; name: string; email: string }[]; required: boolean } | null;
};

/** People in the organisation who are still learning or have an open seat invite. */
async function activeOrgStudents(orgId: string): Promise<number> {
  const [{ count: learning }, { data: pools }] = await Promise.all([
    admin().from("enrolments").select("id", { count: "exact", head: true }).eq("organisation_id", orgId).eq("lms_access", "open"),
    admin().from("seat_pools").select("id").eq("organisation_id", orgId),
  ]);
  const poolIds = (pools ?? []).map((pool) => pool.id as string);
  const { count: invited } = poolIds.length
    ? await admin().from("seat_assignments").select("id", { count: "exact", head: true }).in("seat_pool_id", poolIds).eq("status", "invited")
    : { count: 0 };
  return (learning ?? 0) + (invited ?? 0);
}

/** Works out whether the person may delete their account, and what they lose if they do. */
export async function deletionCheck(viewerUser: AppUser): Promise<DeletionCheck> {
  // The stored roles: viewer() hides Admin until two-step sign-in, but the last admin still can't leave.
  const user = (await loadUser(viewerUser.id)) ?? viewerUser;
  const warnings = [
    "You will be logged out and can't log in again. Your username and email can't be used to get this account back.",
    "Your name, email, registration numbers and \u201cHow did you hear about us?\u201d answer are removed, here and on TalentLMS, where your course record is anonymised.",
    "Payment, invoice and refund records are kept for 5 years, as tax law requires. Invoices in our accounting system (Xero) keep the name and email they were issued to.",
  ];
  let blocked: string | null = null;
  let handoff: DeletionCheck["handoff"] = null;
  if (await ownsDownloads(user.id)) warnings.push("Your downloads are deleted from your Library, and can't be downloaded again.");

  if (user.roles.includes("admin")) {
    const { count } = await admin().from("user_roles").select("user_id", { count: "exact", head: true }).eq("role", "admin");
    if ((count ?? 0) < 2) return { blocked: "You are the only platform administrator. Make someone else an administrator first.", warnings, handoff };
    warnings.push("You lose admin access to CDE Academy.");
  }

  if (user.roles.includes("client") && user.organisationId) {
    const [members, active] = await Promise.all([orgMembers(user.organisationId), activeOrgStudents(user.organisationId)]);
    const others = members.filter((member) => member.userId !== user.id);
    const mine = members.find((member) => member.userId === user.id)?.permissions ?? [];
    if (others.length === 0) {
      // Nobody else to hand over to: invite someone, or (with no active students) leave the organisation unmanaged.
      handoff = { permissions: mine.length ? mine : [...DEFAULT_NEW_ADMIN_PERMISSIONS, "org_settings"], candidates: [], required: active > 0 };
      if (active > 0) {
        blocked = `Your organisation has ${active} active ${active === 1 ? "student" : "students"}, and you are its only admin. Invite another organisation admin to take over first.`;
      } else {
        warnings.push("You are the organisation's only admin, so nobody will be able to manage its seats, reports or payments after this, unless you invite another admin first.");
      }
    } else {
      const unique = permissionsOnlyHeldBy(members, user.id);
      if (unique.length && mine.includes("org_settings")) {
        const people = await loadUsers(others.map((member) => member.userId));
        handoff = { permissions: unique, candidates: people.map((person) => ({ id: person.id, name: person.name, email: person.email })), required: true };
        blocked = `You are the only organisation admin with ${listPermissions(unique)}. Hand ${unique.length === 1 ? "it" : "them"} over to another admin before deleting your account.`;
      } else if (unique.length) {
        // Without Organisation settings they can't hand permissions over themselves.
        blocked = `You are the only organisation admin with ${listPermissions(unique)}. Ask an admin with “Organisation settings” to give ${unique.length === 1 ? "it" : "them"} to someone else before deleting your account.`;
      }
      warnings.push(
        `You are removed as an organisation admin. The organisation's other ${others.length === 1 ? "admin keeps" : `${others.length} admins keep`} managing its seats.`,
      );
    }
  }

  if (user.roles.includes("student")) {
    const { count } = await admin().from("enrolments").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("lms_access", "open");
    if (count) {
      warnings.push(
        `Your access to ${count === 1 ? "your course" : `your ${count} courses`} ends now, and it is not refunded. If you want a refund, ask for it before deleting your account.`,
      );
    }
  }
  return { blocked, warnings, handoff };
}

function listPermissions(permissions: OrgPermission[]): string {
  const names = permissions.map((permission) => `“${orgPermissionInfo[permission].label}”`);
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * Deletes the signed-in person's account. The profile row stays because orders, invoices
 * and refunds point at it, but everything personal is wiped and the login is closed for good.
 */
export async function deleteAccount(user: AppUser, confirmation: string, origin: string): Promise<void> {
  if (confirmation.trim().toUpperCase() !== "DELETE") throw new Error("Type DELETE to confirm.");
  const check = await deletionCheck(user);
  if (check.blocked) throw new Error(check.blocked);

  const { data: open } = await admin().from("enrolments").select("*").eq("user_id", user.id).eq("lms_access", "open");
  for (const enrolment of (open ?? []) as Enrolment[]) await revokeEnrolment(enrolment, "account_deleted");
  // Their downloads: each stamped copy carries their name and email.
  const { data: owned } = await admin().from("entitlements").select("id").eq("user_id", user.id);
  await revokeEntitlements((owned ?? []).map((row) => row.id), "account_deleted");

  const placeholder = `deleted-${user.id}@deleted.invalid`;
  await must(admin().from("organisation_members").delete().eq("user_id", user.id), "Could not delete the account");
  await must(admin().from("user_roles").delete().eq("user_id", user.id), "Could not delete the account");
  const { error } = await admin()
    .from("profiles")
    .update({
      username: `deleted-${user.id.slice(0, 8)}`,
      name_ciphertext: encryptString("Deleted account"),
      email_ciphertext: encryptString(placeholder),
      email_hash: emailHash(placeholder),
      email_confirmed: false,
      hpcsa_number_ciphertext: null,
      nursing_number_ciphertext: null,
      pending_email_ciphertext: null,
      pending_email_hash: null,
      pending_email_token_hash: null,
      pending_email_expires_at: null,
      // Free text that often names people.
      referral_detail_ciphertext: null,
      referral_label: null,
      referral_source_id: null,
      // Their TalentLMS user is anonymised by eraseDeletedLmsUsers, here and on later worker passes until it works.
      lms_erasure_pending: true,
      deleted_at: new Date().toISOString(),
    })
    .eq("id", user.id);
  if (error) throw internal(error);
  // Seats they accepted still carried their name and email for the organisation to see.
  await must(
    admin()
      .from("seat_assignments")
      .update({ name_ciphertext: encryptString("Deleted account"), email_ciphertext: encryptString(placeholder), email_hash: emailHash(placeholder) })
      .eq("user_id", user.id),
    "Could not delete the account",
  );
  // Course feedback: their words and testimonial go; the star ratings stay for the course totals, with the
  // links to them and their enrolment (and so their orders) cleared, so the ratings are anonymous.
  await must(
    admin()
      .from("course_feedback")
      .update({
        course_comment_ciphertext: null,
        academy_comment_ciphertext: null,
        testimonial_ciphertext: null,
        testimonial_consent: false,
        user_id: null,
        enrolment_id: null,
      })
      .eq("user_id", user.id),
    "Could not delete the account",
  );
  // Close the login: a new email nobody owns, and a ban so existing sessions can't refresh.
  const auth = await admin().auth.admin.updateUserById(user.id, { email: placeholder, ban_duration: "876000h" });
  if (auth.error) throw internal(auth.error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "account_deleted", detail: { roles: user.roles } }), "Audit log");
  await sendMail({ to: user.email, ...accountDeletedEmail({ name: user.name, origin }) }).catch(() => undefined);
  await eraseDeletedLmsUsers([user.id]).catch((lmsError) => console.error("TalentLMS erasure failed; the worker retries it", forLog(lmsError)));
}

/**
 * Anonymises the TalentLMS users of deleted accounts (all pending ones, or just `userIds`), and
 * clears each account's flag once every one of its TalentLMS users is done. Run by deleteAccount
 * and on every worker pass, so a TalentLMS outage only delays it. Idempotent.
 */
export async function eraseDeletedLmsUsers(userIds?: string[]): Promise<void> {
  const { talentConfigured, anonymiseTalentUser } = await import("./talent");
  if (!talentConfigured()) return;
  let query = admin().from("profiles").select("id").eq("lms_erasure_pending", true).limit(50);
  if (userIds) query = query.in("id", userIds);
  const { data: pending } = await query;
  for (const { id } of pending ?? []) {
    const { data: rows } = await admin().from("enrolments").select("talentlms_user_id").eq("user_id", id).not("talentlms_user_id", "is", null);
    const talentIds = [...new Set((rows ?? []).map((row) => row.talentlms_user_id as string))];
    try {
      for (const talentId of talentIds) await anonymiseTalentUser(talentId);
    } catch (error) {
      console.error(`TalentLMS erasure for deleted account ${id} failed`, error instanceof Error ? error.message : error);
      continue;
    }
    await logIfFailed(admin().from("profiles").update({ lms_erasure_pending: false }).eq("id", id), "Clearing the TalentLMS erasure flag");
  }
}
