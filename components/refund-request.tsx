"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { readJson } from "@/lib/read-json";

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

const rands = (cents: number) => `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthsText = (count: number) => `${count} ${count === 1 ? "month" : "months"}`;

/**
 * "Request a refund" on a course the student bought themselves. Opens a dialog that works
 * out, at that moment, what they paid, what is kept and what they can get back.
 */
export function RefundRequest({ enrolmentId, courseTitle }: { enrolmentId: string; courseTitle: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [, startRefresh] = useTransition();
  const headingId = `refund-heading-${enrolmentId}`;

  async function call(action: "refund-quote" | "refund") {
    const response = await fetch("/api/student", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, enrolmentId }),
    });
    const json = (await readJson(response).catch(() => ({}))) as { error?: string; quote?: Quote };
    if (!response.ok || !json.quote) throw new Error(json.error ?? "That did not work. Please try again.");
    return json.quote;
  }

  async function open() {
    setError("");
    setDone(false);
    setQuote(null);
    setLoading(true);
    dialog.current?.showModal();
    try {
      setQuote(await call("refund-quote"));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not work out your refund.");
    } finally {
      setLoading(false);
    }
  }

  async function submit() {
    if (sending) return;
    setSending(true);
    setError("");
    try {
      setQuote(await call("refund"));
      setDone(true);
      startRefresh(() => router.refresh());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not send your request.");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      <button type="button" className="secondary px-4 py-1.5 text-sm" onClick={open}>
        Request a refund
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        className="m-auto w-full max-w-md rounded-2xl border border-line p-0 shadow-xl backdrop:bg-navy/40"
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
      >
        <div className="grid gap-4 p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id={headingId} className="text-xl font-semibold text-navy">
                {done ? "Refund requested" : "Request a refund"}
              </h2>
              <p className="text-sm text-ink/70">{courseTitle}</p>
            </div>
            <button type="button" className="secondary px-3 py-1 text-sm" onClick={() => dialog.current?.close()}>
              Close
            </button>
          </div>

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
                      ? `Counted from when you first opened the course, ${new Date(quote.usageStartedAt).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" })}. Part of a month counts as a month.`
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

          <div aria-live="polite" className="empty:hidden">
            {error ? <p className="field-error" role="alert">{error}</p> : null}
          </div>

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
        </div>
      </dialog>
    </>
  );
}
