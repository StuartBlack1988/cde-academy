"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { FormStatus } from "@/components/ui";
import { useSubmit } from "@/lib/use-submit";

function SetPasswordForm() {
  const params = useSearchParams();
  const router = useRouter();
  const { post, busy, error } = useSubmit();
  const tokenHash = params.get("token_hash") ?? "";

  return (
    <main id="main" className="mx-auto max-w-md px-4 py-10">
      <form
        className="card grid gap-3"
        aria-busy={busy}
        onSubmit={async (event) => {
          event.preventDefault();
          const password = String(new FormData(event.currentTarget).get("password") ?? "");
          // Stays busy on success: the page is about to change.
          const json = await post<{ roles?: string[] }>("/api/auth/password", { tokenHash, password }, { leaving: true });
          if (!json) return;
          const roles = json.roles ?? [];
          router.push(roles.length === 1 ? `/${roles[0] === "client" ? "client" : roles[0]}` : "/choose-portal");
          router.refresh();
        }}
      >
        <h1 className="text-2xl font-semibold text-navy">Set your password</h1>
        <p>This confirms your email address. Use at least 8 characters.</p>
        <div>
          <label htmlFor="password">New password</label>
          <input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required />
        </div>
        <FormStatus error={error} />
        {!tokenHash ? <p className="field-error" role="alert">Open the link from your email to set a password.</p> : null}
        <button type="submit" disabled={!tokenHash || busy} aria-busy={busy}>
          {busy ? "Saving…" : "Save password"}
        </button>
      </form>
    </main>
  );
}

export default function SetPasswordPage() {
  return (
    <>
      <PublicHeader />
      <Suspense>
        <SetPasswordForm />
      </Suspense>
      <PublicFooter />
    </>
  );
}
