"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { useSubmit } from "@/lib/use-submit";
import { Modal } from "./modal";
import { FormStatus } from "./ui";
import { LegalCheckboxes } from "./legal-checkboxes";

/**
 * Asks a signed-in person to accept the current Terms and Privacy notice: people an admin or an
 * organisation added (who never saw the register form), and everyone after either page changes.
 * It can't be dismissed; logging out is the way out.
 */
export function LegalPrompt({ updated }: { updated: boolean }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const { post, busy, error } = useSubmit();
  const [leaving, setLeaving] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const reply = await post(
      "/api/profile",
      { action: "accept-legal", acceptedTerms: form.get("acceptedTerms") === "on", acceptedPrivacy: form.get("acceptedPrivacy") === "on" },
      { leaving: true },
    );
    if (!reply) return;
    dialog.current?.close();
    router.refresh();
  }

  async function logOut() {
    setLeaving(true);
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    router.push("/login");
    router.refresh();
  }

  return (
    // It can't be dismissed: Escape would close it without an answer.
    <Modal dialog={dialog} labelledBy="legal-title" autoOpen dismiss="none">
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
        <FormStatus error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="secondary" disabled={busy || leaving} aria-busy={leaving} onClick={logOut}>
            {leaving ? "Logging out…" : "Log out"}
          </button>
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? "Saving…" : "Accept and continue"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
