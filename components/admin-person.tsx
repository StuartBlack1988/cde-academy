"use client";

import { useSubmit } from "@/lib/use-submit";
import { useConfirm } from "./confirm-dialog";
import { FormStatus } from "./ui";

/** Removes someone's authenticator app, for when they lose their phone. They set a new one up at their next sign-in. */
export function ResetMfa({ userId, name }: { userId: string; name: string }) {
  const { post, busy, error, message } = useSubmit();
  const { confirm, dialog } = useConfirm();

  async function reset() {
    if (busy) return;
    const ok = await confirm({
      title: `Reset two-step sign-in for ${name}?`,
      body: "Do this only once you have confirmed it is really them asking. They will set up a new authenticator app the next time they open a portal that needs one.",
      confirmLabel: "Reset two-step sign-in",
      destructive: true,
    });
    if (!ok) return;
    await post("/api/admin", { action: "reset-mfa", id: userId });
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" className="secondary" onClick={reset} disabled={busy} aria-busy={busy}>
        {busy ? "Resetting…" : "Reset two-step sign-in"}
      </button>
      <FormStatus error={error} message={message} className="text-sm" />
      {dialog}
    </span>
  );
}
