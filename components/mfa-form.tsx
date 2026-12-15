"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { readJson } from "@/lib/read-json";

type Setup = { factorId: string; qrCode: string; secret: string };

async function post(body: object): Promise<{ ok: boolean; json: Record<string, unknown> & { error?: string } }> {
  try {
    const response = await fetch("/api/auth/mfa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { ok: response.ok, json: (await readJson(response)) as Record<string, unknown> & { error?: string } };
  } catch {
    return { ok: false, json: { error: "Could not reach the server. Check your connection and try again." } };
  }
}

/** Sets up an authenticator app (mode "enrol") or asks for its code (mode "verify"), then opens `next`. */
export function MfaForm({ mode, next, otherPortals }: { mode: "enrol" | "verify"; next: string; otherPortals: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start() {
    setBusy(true);
    setError("");
    const { ok, json } = await post({ action: "enrol" });
    setBusy(false);
    if (!ok) return setError(json.error ?? "Could not start the set-up.");
    setSetup(json as unknown as Setup);
  }

  async function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const code = String(new FormData(event.currentTarget).get("code") ?? "");
    setBusy(true);
    setError("");
    const { ok, json } = await post({ action: "verify", code, factorId: setup?.factorId });
    if (!ok) {
      setBusy(false);
      return setError(json.error ?? "That did not work. Try again.");
    }
    router.push(next);
    router.refresh();
  }

  const codeForm = (
    <form className="grid gap-3" onSubmit={verify}>
      <div>
        <label htmlFor="mfa-code">6-digit code</label>
        <input
          id="mfa-code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          autoFocus
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "mfa-error" : undefined}
        />
      </div>
      <div aria-live="polite" className="empty:hidden">
        {error ? <p id="mfa-error" className="field-error" role="alert">{error}</p> : null}
      </div>
      <button type="submit" disabled={busy} aria-busy={busy}>
        {busy ? "Checking…" : "Continue"}
      </button>
    </form>
  );

  return (
    <div className="card grid gap-4">
      {mode === "verify" ? (
        <>
          <h2 className="text-xl font-semibold text-navy">Enter your code</h2>
          <p>Open your authenticator app and enter the code it shows for CDE Academy.</p>
          {codeForm}
          <p className="text-sm text-ink/75">Lost your phone? Ask another platform admin to reset your two-step sign-in.</p>
        </>
      ) : setup ? (
        <>
          <h2 className="text-xl font-semibold text-navy">Scan this code</h2>
          <p>Scan it with an authenticator app (such as Google Authenticator or Microsoft Authenticator), then enter the code the app shows.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL from Supabase, not a file to optimise */}
          <img src={setup.qrCode} alt="QR code to add CDE Academy to your authenticator app" width={180} height={180} className="rounded-lg border border-line bg-white p-2" />
          <p className="text-sm">
            Can&apos;t scan it? Enter this key in the app instead: <code className="break-all">{setup.secret}</code>
          </p>
          {codeForm}
        </>
      ) : (
        <>
          <h2 className="text-xl font-semibold text-navy">Set up two-step sign-in</h2>
          <p>
            The Admin portal shows everyone&apos;s personal information, so admins sign in with a password and a code from an authenticator app on
            their phone. It takes about a minute.
          </p>
          <div aria-live="polite" className="empty:hidden">
            {error ? <p className="field-error" role="alert">{error}</p> : null}
          </div>
          <button type="button" onClick={start} disabled={busy} aria-busy={busy}>
            {busy ? "Starting…" : "Set up an authenticator app"}
          </button>
        </>
      )}
      {otherPortals ? (
        <p className="text-sm">
          <Link href="/choose-portal">Continue without the Admin portal</Link>
        </p>
      ) : null}
    </div>
  );
}
