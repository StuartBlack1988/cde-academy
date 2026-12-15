"use client";

import { useState } from "react";
import { readJson } from "@/lib/read-json";

/** Removes another admin's authenticator app, for when they lose their phone. They set a new one up at their next sign-in. */
export function ResetMfa({ userId, name }: { userId: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function reset() {
    if (busy) return;
    if (!window.confirm(`Reset two-step sign-in for ${name}? Do this only once you have confirmed it is really them asking. They will set up a new authenticator app the next time they open the Admin portal.`)) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset-mfa", id: userId }),
      });
      const json = (await readJson(response)) as { error?: string; message?: string };
      if (!response.ok) setError(json.error ?? "That did not work. Please try again.");
      else setMessage(json.message ?? "Done.");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <button type="button" className="secondary" onClick={reset} disabled={busy} aria-busy={busy}>
        {busy ? "Resetting…" : "Reset two-step sign-in"}
      </button>
      <span aria-live="polite" className="text-sm empty:hidden">
        {error ? <span className="field-error" role="alert">{error}</span> : message ? <span className="text-emerald-800">{message}</span> : null}
      </span>
    </span>
  );
}
