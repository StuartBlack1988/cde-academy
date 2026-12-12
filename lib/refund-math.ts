export function partialAmount(totalCents: number, percent: number): number {
  if (percent <= 0 || totalCents <= 0) return 0;
  return Math.round((totalCents * percent) / 100);
}

export type RefundPart = {
  pfPaymentId: string;
  shareCents: number;
  percent: number;
};

/** One Payfast refund per original payment, each for this person's share only. */
export function refundSplits(parts: RefundPart[]): { pfPaymentId: string; amountCents: number }[] {
  return parts
    .map((part) => ({
      pfPaymentId: part.pfPaymentId,
      amountCents: partialAmount(part.shareCents, part.percent),
    }))
    .filter((part) => part.amountCents > 0);
}

export function refundTotal(parts: RefundPart[]): number {
  return refundSplits(parts).reduce((sum, part) => sum + part.amountCents, 0);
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
