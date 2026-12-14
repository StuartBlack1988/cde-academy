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

/** Running access grows from the current end. Lapsed access starts again from now. */
export function nextAccessEnd(currentEnd: Date, months: number, now: Date): Date {
  const base = currentEnd.getTime() > now.getTime() ? currentEnd : now;
  return addMonths(base, months);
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
 * Where a seat hold ends after an extension: a hold still running is extended from its end date,
 * a lapsed one from today (so the organisation always gets the full extension).
 */
export function nextHoldUntil(holdUntil: Date, months: number, now: Date): Date {
  return addMonths(holdUntil.getTime() > now.getTime() ? holdUntil : now, months);
}

/** Payfast won't take less than R5, so a hold extension fee is either free or at least R5. */
export function holdFeeProblem(cents: number): string | null {
  if (!Number.isInteger(cents) || cents < 0 || cents > 10_000_000) return "Enter a fee from R0 to R100 000.";
  if (cents > 0 && cents < 500) return "Payfast's smallest payment is R5. Use 0 to make hold extensions free, or at least R5.";
  return null;
}
