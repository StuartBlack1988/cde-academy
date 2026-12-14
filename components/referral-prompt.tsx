"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { readJson } from "@/lib/read-json";

type Source = { id: string; label: string; asksDetail: boolean };

/** Asks a signed-in person once how they heard about us. Answering or skipping both stop it showing again. */
export function ReferralPrompt({ sources }: { sources: Source[] }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [sourceId, setSourceId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const source = sources.find((item) => item.id === sourceId);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  async function send(body: { sourceId: string | null; detail?: string }) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "referral", ...body }),
      });
      const json = (await readJson(response).catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "That did not work. Please try again.");
        setBusy(false);
        return;
      }
      dialog.current?.close();
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="referral-title"
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border border-line bg-white p-0 text-ink shadow-2xl backdrop:bg-deep/60"
      onCancel={(event) => {
        // Escape counts as skipping, so the question doesn't keep coming back.
        event.preventDefault();
        send({ sourceId: null });
      }}
    >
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
        <div aria-live="polite" className="empty:hidden">
          {error ? <p className="field-error" role="alert">{error}</p> : null}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="secondary" disabled={busy} onClick={() => send({ sourceId: null })}>
            Skip
          </button>
          <button type="submit" disabled={busy || !sourceId} aria-busy={busy}>
            {busy ? "Saving…" : "Submit"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
