"use client";

import { useSubmit } from "@/lib/use-submit";
import { useConfirm } from "./confirm-dialog";
import { FormStatus } from "./ui";

/**
 * Row action in the admin portal (Seats tab and a user's Edit view): adds the course's
 * additional months of free access to an enrolment. Errors and success show in a small line under it.
 */
export function FreeExtension({ enrolmentId, learner, course, months }: { enrolmentId: string; learner: string; course?: string; months: number }) {
  const { post, busy, error, message, setMessage } = useSubmit();
  const { confirm, dialog } = useConfirm();
  const what = course ? `${learner} on ${course}` : learner;
  const monthsLabel = `${months} ${months === 1 ? "month" : "months"}`;

  async function extend() {
    if (busy) return;
    const ok = await confirm({ title: `Add ${monthsLabel} of free access?`, body: `For ${what}. This also reopens their TalentLMS access if it has ended.`, confirmLabel: `Add ${monthsLabel}` });
    if (!ok) return;
    const reply = await post("/api/admin", { action: "months", enrolmentId, months }, { refresh: true });
    if (reply) setMessage("Added");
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
      <FormStatus error={error} message={message} className="text-xs" />
      {dialog}
    </span>
  );
}
