"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";

/** The page to return to after logging in, only if it is on this site (never another origin). */
function safeNext(value: string | null): string | null {
  if (!value || !value.startsWith("/")) return null;
  try {
    const url = new URL(value, window.location.origin);
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : null;
  } catch {
    return null;
  }
}

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState("");
  const idle = params.get("reason") === "idle";

  return (
    <main id="main" className="mx-auto max-w-md px-4 py-10">
      <div className="card grid gap-4">
        <h1 className="text-2xl font-semibold text-navy">Log in</h1>
        {idle ? <p>Your session ended after 15 minutes of inactivity.</p> : null}
        <form
          className="grid gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setError("");
            const form = new FormData(event.currentTarget);
            const response = await fetch("/api/auth/login", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
            });
            const json = (await response.json()) as { error?: string; roles?: string[] };
            if (!response.ok) {
              setError(json.error ?? "Could not log in");
              return;
            }
            const roles = json.roles ?? [];
            const next = safeNext(params.get("next"));
            router.push(next ?? (roles.length === 1 ? `/${roles[0] === "client" ? "client" : roles[0]}` : "/choose-portal"));
            router.refresh();
          }}
        >
          <div>
            <label htmlFor="username">Username</label>
            <input id="username" name="username" autoComplete="username" required />
          </div>
          <div>
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" autoComplete="current-password" required />
          </div>
          {error ? <p className="field-error">{error}</p> : null}
          <button type="submit">Log in</button>
        </form>
        <p className="text-sm">
          <Link href="/forgot-password">Request a new password</Link>
        </p>
        <p className="text-sm">
          New here? <Link href="/register">Register</Link>
        </p>
      </div>
    </main>
  );
}

export default function LoginPage() {
  return (
    <>
      <PublicHeader />
      <Suspense>
        <LoginForm />
      </Suspense>
      <PublicFooter />
    </>
  );
}
