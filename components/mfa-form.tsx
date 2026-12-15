"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useSubmit } from "@/lib/use-submit";
import { FormStatus } from "./ui";

type Setup = { factorId: string; qrCode: string; secret: string };

/** Sets up an authenticator app (mode "enrol") or asks for its code (mode "verify"), then opens `next`. */
export function MfaForm({ mode, next, otherPortals }: { mode: "enrol" | "verify"; next: string; otherPortals: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<Setup | null>(null);
  const { post, busy, error } = useSubmit();

  async function start() {
    const reply = await post<Setup>("/api/auth/mfa", { action: "enrol" });
    if (reply) setSetup(reply);
  }

  async function verify(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code") ?? "");
    // Stays busy on success: the page is about to change.
    const reply = await post("/api/auth/mfa", { action: "verify", code, factorId: setup?.factorId }, { leaving: true });
    if (!reply) return;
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
      <FormStatus error={error} errorId="mfa-error" />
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
          <FormStatus error={error} />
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
