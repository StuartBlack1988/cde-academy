"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

const choices = [1, 2, 3, 6, 12];

/** Row action on the admin Seats tab: adds free months to the learner's enrolment. */
export function SeatExtension({ enrolmentId, learner }: { enrolmentId: string; learner: string }) {
  const router = useRouter();
  const [months, setMonths] = useState(1);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = sending || refreshing;
  const selectId = `extend-${enrolmentId}`;

  async function extend() {
    if (busy) return;
    const label = `${months} ${months === 1 ? "month" : "months"}`;
    if (!window.confirm(`Add ${label} of free access for ${learner}? This also reopens their TalentLMS access if it has ended.`)) return;
    setError("");
    setDone("");
    setSending(true);
    try {
      const response = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "months", enrolmentId, months }),
      });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "That did not work. Please try again.");
        return;
      }
      setDone(`Added ${label}`);
      startRefresh(() => router.refresh());
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="grid justify-items-end gap-1">
      <div className="flex items-center gap-2">
        <label htmlFor={selectId} className="sr-only">
          Extension length for {learner}
        </label>
        <select
          id={selectId}
          className="w-auto py-1.5 text-sm"
          value={months}
          disabled={busy}
          onChange={(event) => setMonths(Number(event.target.value))}
        >
          {choices.map((count) => (
            <option key={count} value={count}>
              {count} mo
            </option>
          ))}
        </select>
        <button type="button" className="secondary whitespace-nowrap px-4 py-1.5 text-sm" disabled={busy} aria-busy={busy} onClick={extend}>
          {busy ? "Adding…" : "Add extension"}
        </button>
      </div>
      <div aria-live="polite" className="text-sm empty:hidden">
        {error ? <p className="field-error">{error}</p> : done ? <p className="font-medium text-emerald-800">{done}</p> : null}
      </div>
    </div>
  );
}
