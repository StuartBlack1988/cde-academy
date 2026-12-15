"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { LegalCheckboxes } from "@/components/legal-checkboxes";
import { readJson } from "@/lib/read-json";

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
  const [error, setError] = useState("");
  const [submitting, setSubmittingState] = useState(false);
  // State updates land on the next render; the ref stops a fast double-click sending twice.
  const inFlight = useRef(false);
  const setSubmitting = (value: boolean) => {
    inFlight.current = value;
    setSubmittingState(value);
  };

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    setError("");
    setSubmitting(true);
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
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(registration),
      });
      const json = (await readJson(response)) as { error?: string; devLink?: string };
      if (!response.ok) {
        setError(json.error ?? "Could not register");
        setSubmitting(false);
        return;
      }
      if (json.devLink) sessionStorage.setItem(DEV_LINK_KEY, json.devLink);
      else sessionStorage.removeItem(DEV_LINK_KEY);
      // Stay disabled: the page is about to change.
      router.push("/register/check-email");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setSubmitting(false);
    }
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
          {error ? <p className="field-error" role="alert">{error}</p> : null}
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
