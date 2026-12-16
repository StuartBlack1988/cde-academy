// How long personal information is kept (POPIA s 14). Pure, so the schedule can be tested and the
// Privacy page can quote it. lib/purge.ts applies it in the daily cron.

const DAY_MS = 24 * 60 * 60 * 1000;

export const RETENTION = {
  /** A seat invite that lapsed or was cancelled keeps the invitee's name and email this long. */
  closedInviteDays: 90,
  /** An account whose owner never set a password (so never used it) is removed after this. */
  unconfirmedAccountDays: 30,
  /** Checkouts that were never paid. */
  unpaidOrderDays: 90,
  /** Cart items not changed for this long. */
  cartItemDays: 90,
  /** TalentLMS learners found with no enrolment here, once resolved. */
  resolvedDriftDays: 90,
  /** Failure details of the nightly TalentLMS sync (can quote outside services' messages). */
  syncItemDays: 90,
  /** The nightly sync's run history (counts only). */
  syncRunDays: 730,
  /** The keyed hash of the network address each download came from (the download itself stays counted). */
  downloadIpDays: 730,
  /** Sign-in records in the audit log. */
  signInAuditDays: 365,
  /** Everything else in the audit log, which records payments and refunds: five years, as for tax records. */
  auditDays: 5 * 365,
} as const;

/** Audit actions kept only for RETENTION.signInAuditDays. */
export const SIGN_IN_AUDIT_ACTIONS = ["signed_in", "sign_in_failed", "mfa_verified", "mfa_failed"] as const;

export type RetentionCutoffs = { -readonly [K in keyof typeof RETENTION]: string };

/** For each rule, the time before which records are removed, as ISO strings for queries. */
export function retentionCutoffs(now: Date): RetentionCutoffs {
  const cutoffs = {} as RetentionCutoffs;
  for (const [key, days] of Object.entries(RETENTION) as [keyof typeof RETENTION, number][]) {
    cutoffs[key] = new Date(now.getTime() - days * DAY_MS).toISOString();
  }
  return cutoffs;
}
