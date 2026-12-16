/** One original Payfast payment and this person's share of it. */
export type RefundPart = {
  pfPaymentId: string;
  shareCents: number;
};

/**
 * Whole months of use from `start` to `now`, counting a started month as a full one.
 * No start (the course was never opened) means no months used.
 */
export function monthsUsed(start: Date | null, now: Date): number {
  if (!start || now.getTime() < start.getTime()) return 0;
  let months = 1;
  while (addCalendarMonths(start, months).getTime() < now.getTime()) months++;
  return months;
}

function addCalendarMonths(date: Date, months: number): Date {
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1, date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return target;
}

/**
 * Whether a student is past the point where they may ask for a refund: the course is completed,
 * or their progress is above `maxPercent` (platform_settings.refund_max_progress_percent). Judged
 * only when they ask; a request made in time stands even if they keep going.
 */
export function refundBlockedByProgress(input: { progressPercent: number; completed: boolean; maxPercent: number }): boolean {
  return input.completed || input.progressPercent >= 100 || input.progressPercent > input.maxPercent;
}

export type RefundQuote = {
  paidCents: number;
  adminFeeCents: number;
  monthPriceCents: number;
  monthsUsed: number;
  usageCents: number;
  /** What is kept: the admin fee plus the months used, never more than was paid. */
  retainedCents: number;
  refundableCents: number;
};

/** Paid, less the non-refundable admin fee and the extension price for each month used. */
export function refundQuote(input: { paidCents: number; adminFeeCents: number; monthPriceCents: number; monthsUsed: number }): RefundQuote {
  const paid = Math.max(0, Math.round(input.paidCents));
  const usage = Math.max(0, input.monthsUsed) * Math.max(0, input.monthPriceCents);
  const retained = Math.min(paid, Math.max(0, input.adminFeeCents) + usage);
  return {
    paidCents: paid,
    adminFeeCents: Math.max(0, input.adminFeeCents),
    monthPriceCents: Math.max(0, input.monthPriceCents),
    monthsUsed: Math.max(0, input.monthsUsed),
    usageCents: usage,
    retainedCents: retained,
    refundableCents: paid - retained,
  };
}

/**
 * Spreads a refund over the original payments, newest first, never refunding more than
 * a payment's share. Older payments are the ones the kept amount is taken from.
 */
export function allocateRefund(parts: RefundPart[], refundCents: number): { pfPaymentId: string; amountCents: number }[] {
  let left = Math.max(0, Math.round(refundCents));
  const result: { pfPaymentId: string; amountCents: number }[] = [];
  for (const part of [...parts].reverse()) {
    if (left <= 0) break;
    const amount = Math.min(left, Math.max(0, part.shareCents));
    if (amount > 0) result.push({ pfPaymentId: part.pfPaymentId, amountCents: amount });
    left -= amount;
  }
  return result.reverse();
}

/** A Payfast refund that was sent and saved on the refund request. */
export type SentRefund = { pfPaymentId: string; amountCents: number; refundId: string };

/**
 * The refunds still to send. A payment counts as refunded once a refund for it
 * is saved, whatever the amount, so a retry never refunds the same payment twice.
 */
export function remainingRefunds(
  planned: { pfPaymentId: string; amountCents: number }[],
  sent: SentRefund[],
): { pfPaymentId: string; amountCents: number }[] {
  const unmatched = [...sent];
  return planned.filter((part) => {
    const index = unmatched.findIndex((done) => done.pfPaymentId === part.pfPaymentId);
    if (index === -1) return true;
    unmatched.splice(index, 1);
    return false;
  });
}

/**
 * Reads payfast_refund_ids. Rows written before refunds were saved one by one hold
 * plain ids, and those were only saved once every refund had gone through.
 */
export function readSentRefunds(stored: unknown): { sent: SentRefund[]; legacyComplete: boolean } {
  const list = Array.isArray(stored) ? stored : [];
  const legacyComplete = list.some((entry) => typeof entry === "string");
  const sent = list.filter(
    (entry): entry is SentRefund =>
      typeof entry === "object" && entry !== null && typeof (entry as SentRefund).pfPaymentId === "string",
  );
  return { sent, legacyComplete };
}
