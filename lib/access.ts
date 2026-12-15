export type LmsAccess = "open" | "revoked";
export type RevokeReason = "time_ended" | "completed" | "refunded" | "account_deleted" | null;

/** Reasons access can never come back from: a refund, or the learner deleting their account. */
export function isFinalRevoke(reason: RevokeReason): boolean {
  return reason === "refunded" || reason === "account_deleted";
}

export type AccessSnapshot = {
  lmsAccess: LmsAccess;
  revokeReason: RevokeReason;
  completedAt: Date | null;
  accessEndsAt: Date;
  /** An extension was applied after completion and its window is still open. */
  extensionWindowOpen: boolean;
};

export type AccessDecision = "allow" | "revoke_time" | "revoke_completed" | "refuse";

export function addMonths(from: Date, months: number): Date {
  const next = new Date(from.getTime());
  next.setMonth(next.getMonth() + months);
  return next;
}

export function decideAccess(snapshot: AccessSnapshot, now: Date): AccessDecision {
  if (isFinalRevoke(snapshot.revokeReason)) return "refuse";
  if (snapshot.completedAt && !snapshot.extensionWindowOpen) return "revoke_completed";
  if (snapshot.accessEndsAt.getTime() <= now.getTime()) return "revoke_time";
  if (snapshot.lmsAccess === "revoked") return "refuse";
  return "allow";
}

export function canExtend(snapshot: AccessSnapshot): boolean {
  return !isFinalRevoke(snapshot.revokeReason);
}

export type EnrolBlock = "ok" | "enrolled" | "invited";

export function enrolmentBlock(input: {
  alreadyEnrolled: boolean;
  openInvite: boolean;
}): EnrolBlock {
  if (input.alreadyEnrolled) return "enrolled";
  if (input.openInvite) return "invited";
  return "ok";
}

export function enrolledMessage(accessEnded: boolean): string {
  if (accessEnded) {
    return "This person is already enrolled on the course. Buy an extension of that enrolment instead of a second one.";
  }
  return "This person is already enrolled on the course.";
}

/**
 * The one rule for every extension, of course access or a seat hold (paid, free, or recorded by an
 * admin): one still running moves on from its end date; one that has lapsed restarts from today, so
 * nobody loses months they paid for.
 */
export function nextEndDate(endsAt: Date, months: number, now: Date): Date {
  return addMonths(endsAt.getTime() > now.getTime() ? endsAt : now, months);
}

/** Course access that has run out of time. Extending it costs the lapsed extension admin fee on top. */
export function accessLapsed(accessEndsAt: Date, now: Date): boolean {
  return accessEndsAt.getTime() <= now.getTime();
}

/**
 * Where a seat hold stands for the organisation: "early" until a month before the hold date (nothing
 * to do yet), "extendable" in that last month (Extend), "lapsed" once the date has passed (Reinstate).
 */
export type HoldStage = "early" | "extendable" | "lapsed";

export function holdStage(holdUntil: Date, now: Date): HoldStage {
  if (holdUntil.getTime() <= now.getTime()) return "lapsed";
  return holdExtendableFrom(holdUntil).getTime() > now.getTime() ? "early" : "extendable";
}

/** The day an organisation can start extending a hold: one month before the hold date. */
export function holdExtendableFrom(holdUntil: Date): Date {
  return addMonths(holdUntil, -1);
}

/** Payfast won't take less than R5, so a hold extension fee is either free or at least R5. */
export function holdFeeProblem(cents: number): string | null {
  if (!Number.isInteger(cents) || cents < 0 || cents > 10_000_000) return "Enter a fee from R0 to R100 000.";
  if (cents > 0 && cents < 500) return "Payfast's smallest payment is R5. Use 0 to make hold extensions free, or at least R5.";
  return null;
}
