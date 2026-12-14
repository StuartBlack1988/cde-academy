"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { readJson } from "@/lib/read-json";

/** Opened from the email-change link. A button (not the page load) confirms, so link scanners can't. */
function ConfirmEmail() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [sending, setSending] = useState(false);

  async function confirm() {
    setSending(true);
    setError("");
    try {
      const response = await fetch("/api/profile/confirm-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const json = (await readJson(response).catch(() => ({}))) as { error?: string; message?: string };
      if (!response.ok) setError(json.error ?? "That did not work. Please try again.");
      else setDone(json.message ?? "Your email address was changed.");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <main id="main" className="mx-auto max-w-md px-4 py-10">
      <div className="card grid gap-3">
        <h1 className="text-2xl font-semibold text-navy">Confirm your new email</h1>
        {done ? (
          <>
            <p className="font-medium text-emerald-800" role="status">
              {done}
            </p>
            <p>Use your new email, or your username, the next time you log in.</p>
            <p>
              <Link href="/profile" className="btn no-underline">
                Go to your profile
              </Link>
            </p>
          </>
        ) : !token ? (
          <p className="field-error" role="alert">This link is missing its code. Open the link from the email again.</p>
        ) : (
          <>
            <p>Confirm that you want to use this email address for your CDE Academy account.</p>
            <div aria-live="polite" className="empty:hidden">
              {error ? <p className="field-error" role="alert">{error}</p> : null}
            </div>
            <div>
              <button type="button" onClick={confirm} disabled={sending} aria-busy={sending}>
                {sending ? "Confirming…" : "Confirm email address"}
              </button>
            </div>
          </>
        )}
      </div>
    </main>
  );
}

export default function ConfirmEmailPage() {
  return (
    <>
      <PublicHeader />
      <Suspense>
        <ConfirmEmail />
      </Suspense>
      <PublicFooter />
    </>
  );
}
