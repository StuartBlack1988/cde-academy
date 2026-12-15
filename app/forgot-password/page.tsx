"use client";

import { PublicFooter, PublicHeader } from "@/components/chrome";
import { FormStatus } from "@/components/ui";
import { useSubmit } from "@/lib/use-submit";

export default function ForgotPasswordPage() {
  const { post, busy, error, message, setMessage } = useSubmit();
  return (
    <>
      <PublicHeader />
      <main id="main" className="mx-auto max-w-md px-4 py-10">
        <form
          className="card grid gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            const reply = await post("/api/auth/forgot", { identifier: new FormData(event.currentTarget).get("identifier") });
            if (reply && !reply.message) setMessage("Check your email.");
          }}
          aria-busy={busy}
        >
          <h1 className="text-2xl font-semibold text-navy">Request a new password</h1>
          <p>Use the username or email on the account. The same email sets a first password or replaces an existing one.</p>
          <div>
            <label htmlFor="identifier">Username or email</label>
            <input id="identifier" name="identifier" required />
          </div>
          <FormStatus error={error} message={message} />
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? "Sending…" : message ? "Send it again" : "Email me a link"}
          </button>
        </form>
      </main>
      <PublicFooter />
    </>
  );
}
