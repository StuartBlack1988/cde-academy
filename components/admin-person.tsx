"use client";

import { useSubmit } from "@/lib/use-submit";
import { FormStatus } from "./ui";

/** Removes another admin's authenticator app, for when they lose their phone. They set a new one up at their next sign-in. */
export function ResetMfa({ userId, name }: { userId: string; name: string }) {
  const { post, busy, error, message } = useSubmit();

  async function reset() {
    if (busy) return;
    if (!window.confirm(`Reset two-step sign-in for ${name}? Do this only once you have confirmed it is really them asking. They will set up a new authenticator app the next time they open the Admin portal.`)) return;
    await post("/api/admin", { action: "reset-mfa", id: userId });
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" className="secondary" onClick={reset} disabled={busy} aria-busy={busy}>
        {busy ? "Resetting…" : "Reset two-step sign-in"}
      </button>
      <FormStatus error={error} message={message} className="text-sm" />
    </span>
  );
}
