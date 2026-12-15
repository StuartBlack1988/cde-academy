"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { readJson } from "@/lib/read-json";
import { LegalCheckboxes } from "./legal-checkboxes";

/**
 * Asks a signed-in person to accept the current Terms and Privacy notice: people an admin or an
 * organisation added (who never saw the register form), and everyone after either page changes.
 * It can't be dismissed; logging out is the way out.
 */
export function LegalPrompt({ updated }: { updated: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
  }, []);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "accept-legal",
          acceptedTerms: form.get("acceptedTerms") === "on",
          acceptedPrivacy: form.get("acceptedPrivacy") === "on",
        }),
      });
      const json = (await readJson(response)) as { error?: string };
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

  async function logOut() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.push("/login");
    router.refresh();
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="legal-title"
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-line bg-white p-0 text-ink shadow-2xl backdrop:bg-deep/60"
      // Escape would close it without an answer.
      onCancel={(event) => event.preventDefault()}
    >
      <form className="grid gap-4 p-6" onSubmit={submit}>
        <h2 id="legal-title" className="text-xl font-semibold text-navy">
          {updated ? "Our Terms and Privacy notice have changed" : "Before you carry on"}
        </h2>
        <p className="text-sm text-ink/75">
          {updated
            ? "Please read the updated pages and accept them to keep using CDE Academy."
            : "Please read our Terms and Privacy notice and accept them to use CDE Academy."}
        </p>
        <LegalCheckboxes idPrefix="legal-prompt" />
        <div aria-live="polite" className="empty:hidden">
          {error ? <p className="field-error" role="alert">{error}</p> : null}
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="secondary" disabled={busy} onClick={logOut}>
            Log out
          </button>
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? "Saving…" : "Accept and continue"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
