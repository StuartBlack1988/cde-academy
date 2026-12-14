"use client";

import { useState } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { readJson } from "@/lib/read-json";

export default function ForgotPasswordPage() {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  return (
    <>
      <PublicHeader />
      <main id="main" className="mx-auto max-w-md px-4 py-10">
        <form
          className="card grid gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setError("");
            const form = new FormData(event.currentTarget);
            const response = await fetch("/api/auth/forgot", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ identifier: form.get("identifier") }),
            });
            const json = (await readJson(response)) as { error?: string; message?: string };
            if (!response.ok) setError(json.error ?? "Could not send the email");
            else setMessage(json.message ?? "Check your email.");
          }}
        >
          <h1 className="text-2xl font-semibold text-navy">Request a new password</h1>
          <p>Use the username or email on the account. The same email sets a first password or replaces an existing one.</p>
          <div>
            <label htmlFor="identifier">Username or email</label>
            <input id="identifier" name="identifier" required />
          </div>
          {error ? <p className="field-error" role="alert">{error}</p> : null}
          {message ? <p>{message}</p> : null}
          <button type="submit">Email me a link</button>
        </form>
      </main>
      <PublicFooter />
    </>
  );
}
