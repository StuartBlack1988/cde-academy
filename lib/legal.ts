// The Terms and Privacy notice: their current versions, and the details of the responsible party
// that the Privacy notice must name (POPIA s 18). Pure, so pages, the API and tests can share it.

/**
 * Bump a version when the page's substance changes. Everyone who accepted an older version is
 * asked to accept again (the acceptance dialog in the portals), and the new date shows on the page.
 * A version is the date, with ".2", ".3"… for a second change on the same day.
 */
export const TERMS_VERSION = "2026-12-16.2";
export const PRIVACY_VERSION = "2026-12-15";

/** The one address people write to. Show it with <ContactEmail /> (components/ui.tsx) on pages. */
export const CONTACT_EMAIL = "Academy@CDEDiabetes.co.za";

/**
 * Who is responsible for the personal information (POPIA s 1 "responsible party") and who handles
 * requests and complaints (the Information Officer, s 55). Fill in every TODO before launch: the
 * Privacy page shows these exactly as written.
 */
export const RESPONSIBLE_PARTY = {
  /** The registered legal name of the business behind CDE Academy. */
  legalName: "TODO: registered company name",
  /** CIPC registration number. */
  registrationNumber: "TODO: registration number",
  /** Physical address. */
  address: "TODO: physical address",
  email: CONTACT_EMAIL,
  informationOfficer: {
    name: "TODO: Information Officer's name",
    email: CONTACT_EMAIL,
  },
} as const;

/** The Information Regulator (South Africa), where people may complain. */
export const INFORMATION_REGULATOR = {
  name: "Information Regulator (South Africa)",
  website: "https://inforegulator.org.za",
  complaintsEmail: "POPIAComplaints@inforegulator.org.za",
  enquiriesEmail: "enquiries@inforegulator.org.za",
} as const;

/** The date part of a version, as YYYY-MM-DD: what the page shows as "Last updated". */
export function versionDate(version: string): string {
  return version.slice(0, 10);
}

/** True when a person's stored acceptance covers the current Terms and Privacy notice. */
export function legalAccepted(accepted: { termsVersion: string | null | undefined; privacyVersion: string | null | undefined }): boolean {
  return accepted.termsVersion === TERMS_VERSION && accepted.privacyVersion === PRIVACY_VERSION;
}

/** The profile columns that record an acceptance made now. */
export function acceptanceColumns(now = new Date()) {
  const at = now.toISOString();
  return { terms_version: TERMS_VERSION, terms_accepted_at: at, privacy_version: PRIVACY_VERSION, privacy_accepted_at: at };
}
