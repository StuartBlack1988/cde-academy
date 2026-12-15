"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { FormStatus } from "@/components/ui";
import { useSubmit } from "@/lib/use-submit";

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
  const { post, busy, error } = useSubmit();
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
            const form = new FormData(event.currentTarget);
            // Stays busy on success: the page is about to change.
            const json = await post<{ roles?: string[]; mfa?: "enrol" | "verify" | null }>(
              "/api/auth/login",
              { username: form.get("username"), password: form.get("password") },
              { leaving: true },
            );
            if (!json) return;
            const roles = json.roles ?? [];
            const next = safeNext(params.get("next"));
            if (json.mfa) {
              router.push(`/mfa${next ? `?next=${encodeURIComponent(next)}` : ""}`);
              router.refresh();
              return;
            }
            router.push(next ?? (roles.length === 1 ? `/${roles[0] === "client" ? "client" : roles[0]}` : "/choose-portal"));
            router.refresh();
          }}
        >
          <div>
            <label htmlFor="username">Username</label>
            <input
              id="username"
              name="username"
              autoComplete="username"
              required
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "login-error" : undefined}
            />
          </div>
          <div>
            <label htmlFor="password">Password</label>
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "login-error" : undefined}
            />
          </div>
          <FormStatus error={error} errorId="login-error" />
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? "Logging in…" : "Log in"}
          </button>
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
