"use client";

import { useRef, useState } from "react";
import { useSubmit } from "@/lib/use-submit";
import { Modal } from "./modal";
import { FormStatus } from "./ui";
import { formatDate, rands } from "@/lib/format";

type Quote = {
  courseTitle: string;
  paidCents: number;
  adminFeeCents: number;
  monthPriceCents: number;
  monthsUsed: number;
  usageCents: number;
  retainedCents: number;
  refundableCents: number;
  usageStartedAt: string | null;
};

const monthsText = (count: number) => `${count} ${count === 1 ? "month" : "months"}`;

/**
 * "Request a refund" on a course the student bought themselves. Opens a dialog that works
 * out, at that moment, what they paid, what is kept and what they can get back.
 */
export function RefundRequest({ enrolmentId, courseTitle }: { enrolmentId: string; courseTitle: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { post, busy: sending, error, setError } = useSubmit();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  async function call(action: "refund-quote" | "refund", refresh = false) {
    const reply = await post<{ quote?: Quote }>("/api/student", { action, enrolmentId }, { refresh });
    if (reply && !reply.quote) setError("That did not work. Please try again.");
    return reply?.quote ?? null;
  }

  async function open() {
    setDone(false);
    setQuote(null);
    setLoading(true);
    dialog.current?.showModal();
    setQuote(await call("refund-quote"));
    setLoading(false);
  }

  async function submit() {
    if (sending) return;
    const next = await call("refund", true);
    if (!next) return;
    setQuote(next);
    setDone(true);
  }

  return (
    <>
      <button type="button" className="secondary px-4 py-1.5 text-sm" onClick={open}>
        Request a refund
      </button>
      <Modal dialog={dialog} size="sm" title={done ? "Refund requested" : "Request a refund"} subtitle={courseTitle}>
        {loading ? <p role="status">Working out your refund…</p> : null}

        {quote ? (
          <>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 rounded-xl border border-line p-4 text-sm">
              <dt>You paid</dt>
              <dd className="text-right font-medium tabular-nums">{rands(quote.paidCents)}</dd>
              <dt>Admin fee (not refundable)</dt>
              <dd className="text-right tabular-nums">− {rands(Math.min(quote.adminFeeCents, quote.paidCents))}</dd>
              <dt>
                Time used: {monthsText(quote.monthsUsed)} × {rands(quote.monthPriceCents)}
                <span className="block text-xs text-ink/75">
                  {quote.usageStartedAt
                    ? `Counted from when you first opened the course, ${formatDate(quote.usageStartedAt)}. Part of a month counts as a month.`
                    : "You haven't opened the course yet, so no time is charged."}
                </span>
              </dt>
              <dd className="text-right tabular-nums">− {rands(Math.max(0, quote.retainedCents - Math.min(quote.adminFeeCents, quote.paidCents)))}</dd>
              <dt className="border-t border-line pt-2 font-semibold text-navy">{done ? "Refund requested" : "You can be refunded"}</dt>
              <dd className="border-t border-line pt-2 text-right text-lg font-semibold text-navy tabular-nums">{rands(quote.refundableCents)}</dd>
            </dl>
            {done ? (
              <p className="font-medium text-emerald-800" role="status">
                Your request was sent. An admin will review it and we&apos;ll email you. Your access stays open until it&apos;s processed.
              </p>
            ) : quote.refundableCents > 0 ? (
              <p className="text-sm text-ink/75">
                This amount is worked out now. When the refund is processed, your access to the course ends.
              </p>
            ) : (
              <p className="text-sm">There is nothing left to refund on this course.</p>
            )}
          </>
        ) : null}

        <FormStatus error={error} />

        <div className="flex justify-end gap-2">
          <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
            {done ? "Done" : "Cancel"}
          </button>
          {!done && quote && quote.refundableCents > 0 ? (
            <button type="button" onClick={submit} disabled={sending} aria-busy={sending}>
              {sending ? "Sending…" : `Request ${rands(quote.refundableCents)}`}
            </button>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
