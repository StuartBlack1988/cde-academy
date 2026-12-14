"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { readJson } from "@/lib/read-json";

/**
 * Row action in the admin portal (Seats tab and a user's Edit view): adds the course's
 * additional months of free access to an enrolment. Errors and success show in a small line under it.
 */
export function FreeExtension({ enrolmentId, learner, course, months }: { enrolmentId: string; learner: string; course?: string; months: number }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = sending || refreshing;
  const what = course ? `${learner} on ${course}` : learner;
  const monthsLabel = `${months} ${months === 1 ? "month" : "months"}`;

  async function extend() {
    if (busy) return;
    if (!window.confirm(`Add ${monthsLabel} of free access for ${what}? This also reopens their TalentLMS access if it has ended.`)) return;
    setError("");
    setDone(false);
    setSending(true);
    try {
      const response = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "months", enrolmentId, months }),
      });
      const json = (await readJson(response).catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "That did not work. Please try again.");
        return;
      }
      setDone(true);
      startRefresh(() => router.refresh());
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        className="secondary whitespace-nowrap"
        disabled={busy}
        aria-busy={busy}
        onClick={extend}
        title={`Add ${monthsLabel} of free access`}
      >
        {busy ? "Adding…" : `+${monthsLabel}`}
        <span className="sr-only"> free for {what}</span>
      </button>
      <span aria-live="polite" className="text-xs empty:hidden">
        {error ? <span className="field-error" role="alert">{error}</span> : done ? <span className="font-medium text-emerald-800" role="status">Added</span> : null}
      </span>
    </span>
  );
}
