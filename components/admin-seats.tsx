"use client";

import { nextEndDate } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { useSubmit } from "@/lib/use-submit";
import { useConfirm } from "./confirm-dialog";
import { FormStatus } from "./ui";

function monthsLabel(months: number): string {
  return `${months} ${months === 1 ? "month" : "months"}`;
}

/**
 * The "+N months" row button on the admin Seats tab. The confirm dialog names the new date before
 * anything changes: running access or holds move on from their end date, lapsed ones restart from today.
 */
function ExtendButton({
  months,
  endsAt,
  what,
  title,
  body,
  payload,
}: {
  months: number;
  endsAt: string | null;
  what: string;
  title: string;
  body: string;
  payload: Record<string, unknown>;
}) {
  const { post, busy, error, message, setMessage } = useSubmit();
  const { confirm, dialog } = useConfirm();
  const label = monthsLabel(months);
  // Running: from the end date. Lapsed: from today.
  const next = endsAt ? nextEndDate(new Date(endsAt), months, new Date()) : null;

  async function extend() {
    if (busy) return;
    const when = endsAt && next ? ` It moves from ${formatDate(endsAt)} to ${formatDate(next)}.` : "";
    const ok = await confirm({ title, body: `For ${what}.${when} ${body}`.trim(), confirmLabel: `Add ${label}` });
    if (!ok) return;
    const reply = await post("/api/admin", payload, { refresh: true });
    if (reply) setMessage("Added");
  }

  return (
    <span className="inline-flex flex-col items-end">
      <button type="button" className="secondary whitespace-nowrap" disabled={busy} aria-busy={busy} onClick={extend} title={title.replace(/\?$/, "")}>
        {busy ? "Adding…" : `+${label}`}
        <span className="sr-only"> free for {what}</span>
      </button>
      <FormStatus error={error} message={message} className="text-xs" />
      {dialog}
    </span>
  );
}

/**
 * Seats tab and a user's Edit view: adds the course's additional months of free access to an
 * enrolment, from the date access ends.
 */
export function FreeExtension({
  enrolmentId,
  learner,
  course,
  months,
  endsAt,
}: {
  enrolmentId: string;
  learner: string;
  course?: string;
  months: number;
  endsAt: string | null;
}) {
  return (
    <ExtendButton
      months={months}
      endsAt={endsAt}
      what={course ? `${learner} on ${course}` : learner}
      title={`Add ${monthsLabel(months)} of free access?`}
      body="This also reopens their TalentLMS access if it has ended."
      payload={{ action: "months", enrolmentId }}
    />
  );
}

/**
 * Seats tab → Extend a seat hold: adds the profile's hold extension months, free, from the hold
 * date, or from today for a lapsed hold. Works at any time, so it is also how an admin reinstates
 * a lapsed hold for free.
 */
export function HoldExtension({ poolId, organisation, course, months, holdUntil }: { poolId: string; organisation: string; course: string; months: number; holdUntil: string }) {
  const lapsed = new Date(holdUntil).getTime() <= Date.now();
  return (
    <ExtendButton
      months={months}
      endsAt={holdUntil}
      what={`${organisation}'s seats on ${course}`}
      title={lapsed ? `Reinstate the hold for ${monthsLabel(months)}?` : `Extend the hold by ${monthsLabel(months)}?`}
      body="The organisation isn't charged."
      payload={{ action: "hold", poolId }}
    />
  );
}
