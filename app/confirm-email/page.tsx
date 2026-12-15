"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { FormStatus } from "@/components/ui";
import { useSubmit } from "@/lib/use-submit";

/** Opened from the email-change link. A button (not the page load) confirms, so link scanners can't. */
function ConfirmEmail() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const { post, busy: sending, error, message: done, setMessage } = useSubmit();

  async function confirm() {
    const reply = await post("/api/profile/confirm-email", { token });
    if (reply && !reply.message) setMessage("Your email address was changed.");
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
            <FormStatus error={error} />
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
