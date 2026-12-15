"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { LegalCheckboxes } from "@/components/legal-checkboxes";
import { FormStatus } from "@/components/ui";
import { useSubmit } from "@/lib/use-submit";

type Role = "student" | "client";

type Registration = {
  role: Role;
  name: string;
  email: string;
  username: string;
  organisationName?: string;
  referralSourceId?: string;
  referralDetail?: string;
  acceptedTerms: boolean;
  acceptedPrivacy: boolean;
};

type Source = { id: string; label: string; asksDetail: boolean };

// Read by /register/check-email. Only set in development, when no email is really sent.
const DEV_LINK_KEY = "cde-register-dev-link";

export function RegisterForm({ sources }: { sources: Source[] }) {
  const router = useRouter();
  const [role, setRole] = useState<Role>("student");
  const [sourceId, setSourceId] = useState("");
  const source = sources.find((item) => item.id === sourceId);
  const { post, busy: submitting, error } = useSubmit();

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const registration: Registration = {
      role,
      name: String(form.get("name") ?? ""),
      email: String(form.get("email") ?? ""),
      username: String(form.get("username") ?? ""),
      organisationName: role === "client" ? String(form.get("organisationName") ?? "") : undefined,
      referralSourceId: sourceId || undefined,
      referralDetail: source?.asksDetail ? String(form.get("referralDetail") ?? "") : undefined,
      acceptedTerms: form.get("acceptedTerms") === "on",
      acceptedPrivacy: form.get("acceptedPrivacy") === "on",
    };
    // Stays busy on success: the page is about to change.
    const json = await post<{ devLink?: string }>("/api/auth/register", registration, { leaving: true });
    if (!json) return;
    if (json.devLink) sessionStorage.setItem(DEV_LINK_KEY, json.devLink);
    else sessionStorage.removeItem(DEV_LINK_KEY);
    router.push("/register/check-email");
  }

  return (
    <>
      <PublicHeader />
      <main id="main" className="mx-auto max-w-md px-4 py-10">
        <form className="card grid gap-3" onSubmit={submit} aria-busy={submitting}>
          <h1 className="text-2xl font-semibold text-navy">Register</h1>
          <p>
            Register as a <strong>Student</strong> to take courses yourself, or as an <strong>Organisation</strong> to
            buy course seats for your organisation and invite your team.
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              aria-pressed={role === "student"}
              className={role === "student" ? "" : "secondary"}
              onClick={() => setRole("student")}
            >
              Student
            </button>
            <button
              type="button"
              aria-pressed={role === "client"}
              className={role === "client" ? "" : "secondary"}
              onClick={() => setRole("client")}
            >
              Organisation
            </button>
          </div>
          <div>
            <label htmlFor="name">Full name</label>
            <input id="name" name="name" autoComplete="name" required />
          </div>
          <div>
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" autoComplete="email" required />
          </div>
          <div>
            <label htmlFor="username">Username</label>
            <input id="username" name="username" autoComplete="username" required minLength={3} />
          </div>
          {role === "client" ? (
            <div>
              <label htmlFor="organisationName">Organisation name</label>
              <input id="organisationName" name="organisationName" autoComplete="organization" required />
            </div>
          ) : null}
          {sources.length ? (
            <div>
              <label htmlFor="referral">How did you hear about us?</label>
              <select id="referral" name="referral" required value={sourceId} onChange={(event) => setSourceId(event.target.value)}>
                <option value="" disabled>
                  Choose one
                </option>
                {sources.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
          {source?.asksDetail ? (
            <div>
              <label htmlFor="referralDetail">
                Tell us more <span className="font-normal text-ink/70">(optional)</span>
              </label>
              <input id="referralDetail" name="referralDetail" maxLength={200} autoComplete="off" />
            </div>
          ) : null}
          <LegalCheckboxes />
          <FormStatus error={error} />
          <button type="submit" disabled={submitting}>
            {submitting ? "Creating account…" : "Create account"}
          </button>
          <p className="text-sm">
            Already registered? <Link href="/login">Log in</Link>
          </p>
        </form>
      </main>
      <PublicFooter />
    </>
  );
}
