"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { LegalCheckboxes } from "@/components/legal-checkboxes";
import { readJson } from "@/lib/read-json";

function AcceptForm() {
  const params = useSearchParams();
  const router = useRouter();
  const token = params.get("token") ?? "";
  const [error, setError] = useState("");
  return (
    <main id="main" className="mx-auto max-w-md px-4 py-10">
      <form
        className="card grid gap-3"
        onSubmit={async (event) => {
          event.preventDefault();
          setError("");
          const form = new FormData(event.currentTarget);
          const response = await fetch("/api/accept", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              token,
              username: form.get("username") || undefined,
              password: form.get("password") || undefined,
              acceptedTerms: form.get("acceptedTerms") === "on",
              acceptedPrivacy: form.get("acceptedPrivacy") === "on",
            }),
          });
          const json = (await readJson(response)) as { error?: string };
          if (!response.ok) {
            setError(json.error ?? "Could not accept the seat");
            return;
          }
          router.push("/student");
          router.refresh();
        }}
      >
        <h1 className="text-2xl font-semibold text-navy">Accept your seat</h1>
        <p>If you already have an account, log in first, then open this link again. If you are new, choose a username and password. Access starts today.</p>
        <p className="rounded-xl bg-mist px-4 py-3 text-base">
          The organisation that reserved this seat will see your name, email address, progress, completion and access dates for this course, so it
          can follow the training it paid for. It does not see your password or any other course you take.
        </p>
        <div>
          <label htmlFor="username">Username</label>
          <input id="username" name="username" />
        </div>
        <div>
          <label htmlFor="password">Password</label>
          <input id="password" name="password" type="password" minLength={8} />
        </div>
        <LegalCheckboxes />
        {error ? <p className="field-error" role="alert">{error}</p> : null}
        {!token ? <p className="field-error" role="alert">This invite link is missing its token.</p> : null}
        <button type="submit">Accept seat</button>
      </form>
    </main>
  );
}

export default function AcceptPage() {
  return (
    <>
      <PublicHeader />
      <Suspense>
        <AcceptForm />
      </Suspense>
      <PublicFooter />
    </>
  );
}
