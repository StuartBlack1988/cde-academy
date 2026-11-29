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
