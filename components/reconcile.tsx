"use client";

import { useId, useState } from "react";
import { todaySast } from "@/lib/format";
import { useSubmit } from "@/lib/use-submit";
import { useConfirm } from "./confirm-dialog";
import { FormStatus } from "./ui";

type Options = {
  organisations: { id: string; name: string }[];
  students: { id: string; name: string; email: string }[];
  courses: { id: string; title: string; individualPriceCents: number; seatPriceCents: number; extensionPriceCents: number }[];
};

const today = () => todaySast();
const toCents = (value: FormDataEntryValue | null) => Math.round(Number(String(value ?? "").replace(/[\s,R]/g, "")) * 100);
const optional = (value: FormDataEntryValue | null) => String(value ?? "").trim() || undefined;

/** Posts to the admin API and refreshes the page, keeping the message and busy state. */
function useAdminPost() {
  const { post, busy, error, message, setMessage } = useSubmit();
  const result = error ? { ok: false, message: error } : message ? { ok: true, message } : null;
  return {
    busy,
    result,
    async send(body: Record<string, unknown>): Promise<boolean> {
      const reply = await post("/api/admin", body, { refresh: true });
      if (reply && !reply.message) setMessage("Saved.");
      return Boolean(reply);
    },
  };
}

function Result({ result }: { result: { ok: boolean; message: string } | null }) {
  return <FormStatus error={result && !result.ok ? result.message : undefined} message={result?.ok ? result.message : undefined} className="text-sm" />;
}

const KINDS = {
  organisation: [
    ["seat_purchase", "Seats on a course"],
    ["hold_extension", "Seat hold extension"],
    ["manual_payment", "Something else (payment only)"],
  ],
  student: [
    ["individual_enrolment", "Course enrolment"],
    ["individual_extension", "Access extension"],
    ["manual_payment", "Something else (payment only)"],
  ],
} as const;

/** Billing → Record a payment received outside Payfast (EFT, cash). */
export function RecordPayment({ options, bankCodeSet }: { options: Options; bankCodeSet: boolean }) {
  const id = useId();
  const post = useAdminPost();
  const [payerType, setPayerType] = useState<"organisation" | "student">("organisation");
  const [kind, setKind] = useState<string>("seat_purchase");
  const payers = payerType === "organisation" ? options.organisations.map((org) => ({ id: org.id, label: org.name })) : options.students.map((s) => ({ id: s.id, label: `${s.name} (${s.email})` }));
  const needsQuantity = kind === "seat_purchase" || kind === "individual_extension" || kind === "hold_extension";
  const quantityLabel = kind === "seat_purchase" ? "Seats paid for" : "Months";

  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const ok = await post.send({
          action: "manual-payment",
          payerType,
          payerId: String(data.get("payerId") ?? ""),
          kind,
          courseId: String(data.get("courseId") ?? ""),
          quantity: needsQuantity && data.get("quantity") ? Number(data.get("quantity")) : undefined,
          description: kind === "manual_payment" ? optional(data.get("description")) : undefined,
          amountCents: toCents(data.get("amount")),
          method: String(data.get("method") ?? "eft"),
          paidAt: String(data.get("paidAt") ?? ""),
          reference: optional(data.get("reference")),
          note: optional(data.get("note")),
        });
        if (ok) form.reset();
      }}
    >
      {!bankCodeSet ? (
        <p className="rounded-lg border border-amber-600/30 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Set the Xero bank account code in Profile → Admin first. Until then the payment is recorded here but its Xero invoice waits.
        </p>
      ) : null}
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1 font-semibold">Who paid</legend>
        {(["organisation", "student"] as const).map((type) => (
          <label key={type} className="inline-flex items-center gap-2 font-normal">
            <input
              type="radio"
              name="payerType"
              value={type}
              checked={payerType === type}
              onChange={() => {
                setPayerType(type);
                setKind(KINDS[type][0][0]);
              }}
            />
            {type === "organisation" ? "An organisation" : "A student paying for themselves"}
          </label>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor={`${id}-payer`}>{payerType === "organisation" ? "Organisation" : "Student"}</label>
          <select id={`${id}-payer`} name="payerId" required defaultValue="" key={payerType}>
            <option value="" disabled>
              Choose…
            </option>
            {payers.map((payer) => (
              <option key={payer.id} value={payer.id}>
                {payer.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-kind`}>What it was for</label>
          <select id={`${id}-kind`} value={kind} onChange={(event) => setKind(event.target.value)}>
            {KINDS[payerType].map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-course`}>Course</label>
          <select id={`${id}-course`} name="courseId" required defaultValue="">
            <option value="" disabled>
              Choose…
            </option>
            {options.courses.map((course) => (
              <option key={course.id} value={course.id}>
                {course.title}
              </option>
            ))}
          </select>
        </div>
        {needsQuantity ? (
          <div>
            <label htmlFor={`${id}-qty`}>{quantityLabel}</label>
            <input id={`${id}-qty`} name="quantity" type="number" min={1} max={kind === "seat_purchase" ? 10000 : 36} required={kind !== "hold_extension"} />
            {kind === "hold_extension" ? <p className="mt-1 text-sm text-ink/70">Leave blank to use the standard hold extension length.</p> : null}
          </div>
        ) : (
          <div>
            <label htmlFor={`${id}-desc`}>Invoice description</label>
            <input id={`${id}-desc`} name="description" maxLength={200} required minLength={3} placeholder="e.g. On-site workshop, March 2027" />
          </div>
        )}
        <div>
          <label htmlFor={`${id}-amount`}>Amount received (R)</label>
          <input id={`${id}-amount`} name="amount" inputMode="decimal" required pattern="[0-9 ,]*(\.[0-9]{1,2})?" />
        </div>
        <div>
          <label htmlFor={`${id}-method`}>Paid by</label>
          <select id={`${id}-method`} name="method" defaultValue="eft">
            <option value="eft">EFT / bank transfer</option>
            <option value="cash">Cash</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${id}-date`}>Date received</label>
          <input id={`${id}-date`} name="paidAt" type="date" required max={today()} defaultValue={today()} />
        </div>
        <div>
          <label htmlFor={`${id}-ref`}>Bank reference</label>
          <input id={`${id}-ref`} name="reference" maxLength={100} aria-describedby={`${id}-ref-hint`} />
          <p id={`${id}-ref-hint`} className="mt-1 text-sm text-ink/70">
            As it shows on the bank statement, so Xero can match it.
          </p>
        </div>
      </div>
      <div>
        <label htmlFor={`${id}-note`}>Internal note (optional)</label>
        <input id={`${id}-note`} name="note" maxLength={500} />
      </div>
      <p className="text-sm text-ink/75">
        Recording it sets up what was paid for, exactly as a Payfast payment would, and creates a paid invoice in Xero against your bank account.
        The payer gets the usual payment email with the invoice.
      </p>
      <Result result={post.result} />
      <div>
        <button className="btn" type="submit" disabled={post.busy} aria-busy={post.busy}>
          {post.busy ? "Recording…" : "Record payment"}
        </button>
      </div>
    </form>
  );
}

/** Billing → per order: record money paid back outside the refund request flow. */
export function RecordRefund({
  orderId,
  leftCents,
  canEndAccess,
  download = null,
  label,
}: {
  orderId: string;
  leftCents: number;
  canEndAccess: boolean;
  /** For a download order: whether the buyer has downloaded it. */
  download?: { downloaded: boolean } | null;
  label: string;
}) {
  const id = useId();
  const post = useAdminPost();
  const { confirm, dialog } = useConfirm();
  if (leftCents <= 0) return <span className="text-sm text-ink/70">Fully refunded</span>;
  return (
    <>
      <details className="group">
        <summary className="btn secondary cursor-pointer whitespace-nowrap px-3 py-1 text-sm">
          Record refund<span className="sr-only"> for {label}</span>
        </summary>
        <form
          className="mt-3 grid min-w-72 gap-3 rounded-xl border border-line bg-paper p-3 text-left"
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const amountCents = toCents(data.get("amount"));
            const endAccess = data.get("endAccess") === "on";
            const ending = download
              ? {
                  title: "End their access to this download?",
                  body: download.downloaded
                    ? "They have already downloaded it, so the Terms don't require a refund. Their copy is deleted and the download leaves their Library. This can't be undone."
                    : "Their copy is deleted and the download leaves their Library. This can't be undone.",
                }
              : { title: "End their course access now?", body: "This can't be undone." };
            if (endAccess && !(await confirm({ ...ending, confirmLabel: "Record refund and end access", destructive: true }))) return;
            await post.send({
              action: "manual-refund",
              orderId,
              amountCents,
              method: String(data.get("method") ?? "bank_transfer"),
              refundedAt: String(data.get("refundedAt") ?? ""),
              reference: optional(data.get("reference")),
              note: optional(data.get("note")),
              endAccess,
            });
          }}
        >
          <div>
            <label htmlFor={`${id}-amount`}>Amount refunded (R)</label>
            <input id={`${id}-amount`} name="amount" inputMode="decimal" required defaultValue={(leftCents / 100).toFixed(2)} aria-describedby={`${id}-left`} />
            <p id={`${id}-left`} className="mt-1 text-sm text-ink/70">
              Up to R{(leftCents / 100).toFixed(2)} not yet refunded.
            </p>
          </div>
          <div>
            <label htmlFor={`${id}-method`}>Paid back by</label>
            <select id={`${id}-method`} name="method" defaultValue="bank_transfer">
              <option value="bank_transfer">Bank transfer from our account</option>
              <option value="payfast">Payfast dashboard refund</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-date`}>Date refunded</label>
            <input id={`${id}-date`} name="refundedAt" type="date" required max={today()} defaultValue={today()} />
          </div>
          <div>
            <label htmlFor={`${id}-ref`}>Bank reference</label>
            <input id={`${id}-ref`} name="reference" maxLength={100} />
          </div>
          <div>
            <label htmlFor={`${id}-note`}>Internal note (optional)</label>
            <input id={`${id}-note`} name="note" maxLength={500} />
          </div>
          {canEndAccess ? (
            <label className="inline-flex items-center gap-2 font-normal">
              <input type="checkbox" name="endAccess" />{" "}
              {download ? "End their access to this download and delete their copy" : "End the student\u2019s access to this course"}
            </label>
          ) : null}
          <Result result={post.result} />
          <button className="btn" type="submit" disabled={post.busy} aria-busy={post.busy}>
            {post.busy ? "Recording…" : "Record refund"}
          </button>
        </form>
      </details>
      {dialog}
    </>
  );
}
