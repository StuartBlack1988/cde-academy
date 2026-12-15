"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useSubmit } from "@/lib/use-submit";
import { Modal } from "./modal";
import { FormStatus } from "./ui";

type Source = { id: string; label: string; asksDetail: boolean };

/** Asks a signed-in person once how they heard about us. Answering or skipping both stop it showing again. */
export function ReferralPrompt({ sources }: { sources: Source[] }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [sourceId, setSourceId] = useState("");
  const { post, busy, error } = useSubmit();
  const source = sources.find((item) => item.id === sourceId);

  async function send(body: { sourceId: string | null; detail?: string }) {
    const reply = await post("/api/profile", { action: "referral", ...body }, { leaving: true });
    if (!reply) return;
    dialog.current?.close();
    router.refresh();
  }

  return (
    // Escape counts as skipping, so the question doesn't keep coming back.
    <Modal dialog={dialog} size="sm" labelledBy="referral-title" autoOpen dismiss={() => send({ sourceId: null })}>
      <form
        className="grid gap-4 p-6"
        onSubmit={(event) => {
          event.preventDefault();
          const detail = String(new FormData(event.currentTarget).get("detail") ?? "");
          send({ sourceId, detail: source?.asksDetail ? detail : undefined });
        }}
      >
        <h2 id="referral-title" className="text-xl font-semibold text-navy">
          How did you hear about us?
        </h2>
        <p className="text-sm text-ink/75">One quick question. It helps us reach more health professionals. We only ask once.</p>
        <fieldset className="grid gap-2">
          <legend className="sr-only">How did you hear about us?</legend>
          {sources.map((item) => (
            <label key={item.id} className="m-0 flex items-center gap-3 rounded-xl border border-line px-3 py-2 font-normal has-[:checked]:border-navy has-[:checked]:bg-mist">
              <input type="radio" name="source" value={item.id} checked={sourceId === item.id} onChange={() => setSourceId(item.id)} className="h-4 w-4" />
              {item.label}
            </label>
          ))}
        </fieldset>
        {source?.asksDetail ? (
          <div>
            <label htmlFor="referral-detail">
              Tell us more <span className="font-normal text-ink/70">(optional)</span>
            </label>
            <input id="referral-detail" name="detail" maxLength={200} autoComplete="off" />
          </div>
        ) : null}
        <FormStatus error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="secondary" disabled={busy} onClick={() => send({ sourceId: null })}>
            Skip
          </button>
          <button type="submit" disabled={busy || !sourceId} aria-busy={busy}>
            {busy ? "Saving…" : "Submit"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
