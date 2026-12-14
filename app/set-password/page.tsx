"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { readJson } from "@/lib/read-json";

function SetPasswordForm() {
  const params = useSearchParams();
  const router = useRouter();
  const [error, setError] = useState("");
  const tokenHash = params.get("token_hash") ?? "";

  return (
    <main id="main" className="mx-auto max-w-md px-4 py-10">
      <form
        className="card grid gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          setError("");
          const password = String(new FormData(event.currentTarget).get("password") ?? "");
          const response = await fetch("/api/auth/password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ tokenHash, password }),
          });
          const json = (await readJson(response)) as { error?: string; roles?: string[] };
          if (!response.ok) {
            setError(json.error ?? "Could not set the password");
            return;
          }
          const roles = json.roles ?? [];
          router.push(roles.length === 1 ? `/${roles[0] === "client" ? "client" : roles[0]}` : "/choose-portal");
          router.refresh();
        }}
      >
        <h1 className="text-2xl font-semibold text-navy">Set your password</h1>
        <p>This confirms your email address. Use at least 8 characters.</p>
        <div>
          <label htmlFor="password">New password</label>
          <input id="password" name="password" type="password" minLength={8} required />
        </div>
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        {!tokenHash ? <p className="field-error" role="alert">Open the link from your email to set a password.</p> : null}
        <button type="submit" disabled={!tokenHash}>
          Save password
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
