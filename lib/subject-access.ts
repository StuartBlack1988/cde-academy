// Everything CDE Academy holds about one person, for a POPIA s 23 access request: the person
// downloads it from their profile, or an admin downloads it for them from the Users tab.

import { loadUser } from "./accounts";
import { decryptString, emailHash } from "./crypto";
import { admin } from "./db";
import { CONTACT_EMAIL } from "./legal";
import { openReferralDetail } from "./referrals";

const decryptOrNull = (value: unknown) => {
  if (typeof value !== "string" || !value) return null;
  try {
    return decryptString(value);
  } catch {
    return null;
  }
};

/** Outside services that hold some of the same information, as the Privacy notice lists them. */
const ELSEWHERE = [
  "TalentLMS: your name, email address and course progress, under the TalentLMS user ids below.",
  "Xero: the name, billing email and VAT number on invoices and credit notes for your orders.",
  "Payfast: the name, email address and amount of each payment, under the Payfast references below.",
  "Resend: the emails we sent you, for its own short retention period.",
];

export async function personalDataExport(userId: string) {
  const user = await loadUser(userId);
  if (!user) throw new Error("That person was not found.");
  const [{ data: profile }, { data: member }, { data: enrolments }, { data: seats }, { data: orders }, { data: refunds }, { data: audit }, { data: feedback }, { data: cart }] = await Promise.all([
    admin().from("profiles").select("*").eq("id", userId).single(),
    admin().from("organisation_members").select("organisation_id, permissions").eq("user_id", userId).maybeSingle(),
    admin().from("enrolments").select("*").eq("user_id", userId),
    admin().from("seat_assignments").select("*").or(`user_id.eq.${userId},email_hash.eq.${emailHash(user.email)}`),
    admin().from("orders").select("id, type, course_id, product_id, quantity, amount_cents, status, pf_payment_id, created_at").eq("payer_user_id", userId),
    admin().from("refund_requests").select("id, enrolment_id, amount_cents, status, created_at, resolved_at").eq("payer_user_id", userId),
    admin().from("audit_log").select("action, detail, created_at").eq("actor_id", userId).order("created_at", { ascending: true }),
    admin().from("course_feedback").select("*").eq("user_id", userId),
    admin().from("cart_items").select("line_type, quantity, months, bill_to_organisation_id, added_at, updated_at, products(course_id, title)").eq("user_id", userId),
  ]);
  const [{ data: owned }, { data: licences }] = await Promise.all([
    admin()
      .from("entitlements")
      .select("id, product_id, order_id, granted_at, licensed_at, licensed_path, first_downloaded_at, download_count, revoked_at, revoke_reason, download_events(at)")
      .eq("user_id", userId),
    admin().from("checkouts").select("id, licence_version, licence_accepted_at").eq("payer_user_id", userId).not("licence_accepted_at", "is", null),
  ]);
  const productIds = [...new Set([...(orders ?? []).map((row) => row.product_id), ...(owned ?? []).map((row) => row.product_id)].filter((id): id is string => Boolean(id)))];
  const { data: productRows } = productIds.length ? await admin().from("products").select("id, title").in("id", productIds) : { data: [] };
  const product = (id: unknown) => (productRows ?? []).find((row) => row.id === id)?.title ?? null;
  const enrolmentIds = (enrolments ?? []).map((row) => row.id as string);
  const courseIds = [
    ...new Set([
      ...(enrolments ?? []).map((row) => row.course_id),
      ...(seats ?? []).map((row) => row.course_id),
      ...(orders ?? []).map((row) => row.course_id),
      ...(feedback ?? []).map((row) => row.course_id),
      ...(cart ?? []).map((row) => (row.products as { course_id: string | null } | null)?.course_id),
    ]),
    // Download purchases and download cart lines have no course.
  ].filter((id): id is string => typeof id === "string");
  const poolIds = [...new Set((seats ?? []).map((row) => row.seat_pool_id as string))];
  const [{ data: extensions }, { data: courses }, { data: pools }] = await Promise.all([
    enrolmentIds.length ? admin().from("enrolment_extensions").select("enrolment_id, months, source, created_at").in("enrolment_id", enrolmentIds) : Promise.resolve({ data: [] }),
    courseIds.length ? admin().from("courses").select("id, title").in("id", courseIds) : Promise.resolve({ data: [] }),
    poolIds.length ? admin().from("seat_pools").select("id, organisation_id").in("id", poolIds) : Promise.resolve({ data: [] }),
  ]);
  const orgIds = [...new Set([member?.organisation_id, ...(enrolments ?? []).map((row) => row.organisation_id), ...(pools ?? []).map((row) => row.organisation_id)].filter(Boolean))] as string[];
  const { data: orgs } = orgIds.length ? await admin().from("organisations").select("*").in("id", orgIds) : { data: [] };
  const course = (id: unknown) => (courses ?? []).find((row) => row.id === id)?.title ?? null;
  const orgName = (id: unknown) => (orgs ?? []).find((row) => row.id === id)?.name ?? null;
  const ownOrg = (orgs ?? []).find((row) => row.id === member?.organisation_id);

  return {
    about: `Everything CDE Academy holds about this person, as of the time below. Questions: ${CONTACT_EMAIL}.`,
    generatedAt: new Date().toISOString(),
    account: {
      id: user.id,
      username: user.username,
      name: user.name,
      email: user.email,
      emailConfirmed: user.emailConfirmed,
      createdAt: profile?.created_at ?? null,
      deletedAt: profile?.deleted_at ?? null,
      roles: user.roles,
      hpcsaNumber: decryptOrNull(profile?.hpcsa_number_ciphertext),
      nursingNumber: decryptOrNull(profile?.nursing_number_ciphertext),
      pendingEmailChange: decryptOrNull(profile?.pending_email_ciphertext),
      howTheyHeardAboutUs: profile?.referral_label ? { answer: profile.referral_label, detail: openReferralDetail(profile.referral_detail_ciphertext), answeredAt: profile.referral_answered_at } : null,
      termsAccepted: profile?.terms_version ? { version: profile.terms_version, at: profile.terms_accepted_at } : null,
      privacyAccepted: profile?.privacy_version ? { version: profile.privacy_version, at: profile.privacy_accepted_at } : null,
    },
    organisation: ownOrg
      ? {
          name: ownOrg.name,
          billingEmail: decryptOrNull(ownOrg.billing_email_ciphertext),
          vatNumber: ownOrg.vat_number,
          yourPermissions: member?.permissions ?? [],
        }
      : null,
    courses: (enrolments ?? []).map((row) => ({
      course: course(row.course_id),
      through: row.source === "org_seat" ? orgName(row.organisation_id) ?? "An organisation seat" : "Bought yourself",
      accessStarts: row.access_starts_at,
      accessEnds: row.access_ends_at,
      progressPercent: row.progress_percent,
      timeSpentSeconds: row.lms_time_spent_seconds,
      completedAt: row.completed_at,
      access: row.lms_access,
      accessEndedBecause: row.revoke_reason,
      talentlmsUserId: row.talentlms_user_id,
      extensions: (extensions ?? []).filter((ext) => ext.enrolment_id === row.id).map(({ months, source, created_at }) => ({ months, source, at: created_at })),
    })),
    seatInvitations: (seats ?? []).map((row) => ({
      course: course(row.course_id),
      organisation: orgName((pools ?? []).find((pool) => pool.id === row.seat_pool_id)?.organisation_id),
      nameGiven: decryptOrNull(row.name_ciphertext),
      emailGiven: decryptOrNull(row.email_ciphertext),
      status: row.status,
      invitedAt: row.invited_at,
      acceptedAt: row.accepted_at,
    })),
    orders: (orders ?? []).map((row) => ({
      id: row.id,
      type: row.type,
      course: course(row.course_id),
      download: product(row.product_id),
      quantity: row.quantity,
      amountRands: row.amount_cents / 100,
      status: row.status,
      payfastReference: row.pf_payment_id,
      at: row.created_at,
    })),
    cart: (cart ?? []).map((row) => ({
      item: row.line_type,
      course: course((row.products as { course_id: string | null } | null)?.course_id),
      download: row.line_type === "download" ? ((row.products as { title: string | null } | null)?.title ?? null) : null,
      quantity: row.quantity,
      months: row.months,
      invoicedToOrganisation: row.bill_to_organisation_id !== null,
      addedAt: row.added_at,
      changedAt: row.updated_at,
    })),
    downloads: (owned ?? []).map((row) => ({
      download: product(row.product_id),
      orderId: row.order_id,
      boughtAt: row.granted_at,
      yourCopyMadeAt: row.licensed_at,
      yourCopyStored: Boolean(row.licensed_path),
      firstDownloadedAt: row.first_downloaded_at,
      timesDownloaded: row.download_count,
      // The IP address is kept only as a one-way hash, so it isn't listed.
      downloadedAt: ((row.download_events ?? []) as { at: string }[]).map((event) => event.at).sort(),
      accessEnded: row.revoked_at,
      accessEndedBecause: row.revoke_reason,
    })),
    digitalContentLicence: (licences ?? []).map((row) => ({ version: row.licence_version, acceptedAt: row.licence_accepted_at })),
    refunds: (refunds ?? []).map((row) => ({ amountRands: row.amount_cents / 100, status: row.status, requestedAt: row.created_at, resolvedAt: row.resolved_at })),
    courseFeedback: (feedback ?? []).map((row) => ({
      course: course(row.course_id),
      skipped: row.skipped,
      courseRating: row.course_rating,
      courseComment: decryptOrNull(row.course_comment_ciphertext),
      academyRating: row.academy_rating,
      academyComment: decryptOrNull(row.academy_comment_ciphertext),
      testimonial: decryptOrNull(row.testimonial_ciphertext),
      mayPublishTestimonial: row.testimonial_consent,
      at: row.created_at,
    })),
    activity: (audit ?? []).map((row) => ({ action: row.action, detail: row.detail, at: row.created_at })),
    heldElsewhere: ELSEWHERE,
  };
}

/** The export as a JSON download response body and file name. */
export async function personalDataFile(userId: string): Promise<{ body: string; filename: string }> {
  const data = await personalDataExport(userId);
  return { body: JSON.stringify(data, null, 2), filename: `cde-academy-data-${data.account.username}-${data.generatedAt.slice(0, 10)}.json` };
}
