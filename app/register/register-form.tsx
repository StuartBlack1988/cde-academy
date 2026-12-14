"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";

type Role = "student" | "client";

type Registration = {
  role: Role;
  name: string;
  email: string;
  username: string;
  organisationName?: string;
  referralSourceId?: string;
  referralDetail?: string;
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
  const [existing, setExisting] = useState<{ registration: Registration; hasRole: boolean } | null>(null);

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
    };
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(registration),
      });
      const json = (await response.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        hasRole?: boolean;
        devLink?: string;
      };
      if (response.status === 409 && json.code === "email_registered") {
        setExisting({ registration, hasRole: Boolean(json.hasRole) });
        setSubmitting(false);
        return;
      }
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
          {error ? <p className="field-error">{error}</p> : null}
          <button type="submit" disabled={submitting}>
            {submitting ? "Creating account…" : "Create account"}
          </button>
          <p className="text-sm">
            Already registered? <Link href="/login">Log in</Link>
          </p>
        </form>
      </main>
      <PublicFooter />
      {existing ? (
        <ExistingAccountDialog
          registration={existing.registration}
          hasRole={existing.hasRole}
          onClose={() => setExisting(null)}
        />
      ) : null}
    </>
  );
}

function ExistingAccountDialog({
  registration,
  hasRole,
  onClose,
}: {
  registration: Registration;
  hasRole: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const [busy, setBusyState] = useState(false);
  const inFlight = useRef(false);
  const setBusy = (value: boolean) => {
    inFlight.current = value;
    setBusyState(value);
  };
  const roleName = registration.role === "client" ? "an organisation" : "a student";

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  function requestClose() {
    if (!busy) onClose();
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    setError("");
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const username = String(form.get("username") ?? "");
    const password = String(form.get("password") ?? "");
    try {
      const login = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const loginJson = (await login.json().catch(() => ({}))) as { error?: string; roles?: string[] };
      if (!login.ok) {
        setError(loginJson.error ?? "Could not log in");
        setBusy(false);
        return;
      }
      const roles = loginJson.roles ?? [];
      if (!roles.includes(registration.role)) {
        // Logged in to an account without this role yet: add it, as the person set out to do.
        const added = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...registration, username, password }),
        });
        const addedJson = (await added.json().catch(() => ({}))) as { error?: string };
        if (!added.ok) {
          setError(addedJson.error ?? "Logged in, but could not add the new registration.");
          setBusy(false);
          return;
        }
        router.push(`/${registration.role}`);
      } else {
        router.push(roles.length === 1 ? `/${roles[0]}` : "/choose-portal");
      }
      router.refresh();
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="existing-account-title"
      className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-2xl border border-line bg-white p-0 text-ink shadow-2xl backdrop:bg-deep/60"
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onClose={() => {
        if (!dialog.current?.open) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <form className="grid gap-3 p-6" onSubmit={submit} aria-busy={busy}>
        <h2 id="existing-account-title" className="text-xl font-semibold text-navy">
          You already have an account
        </h2>
        <p>
          {registration.email} is already registered.{" "}
          {hasRole
            ? "Log in to continue."
            : `Log in to add ${roleName} registration to your account.`}
        </p>
        <div>
          <label htmlFor="existing-username">Username</label>
          <input id="existing-username" name="username" autoComplete="username" required autoFocus />
        </div>
        <div>
          <label htmlFor="existing-password">Password</label>
          <input id="existing-password" name="password" type="password" autoComplete="current-password" required />
        </div>
        {error ? <p className="field-error">{error}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={busy}>
            {busy ? "Logging in…" : "Log in"}
          </button>
          <button type="button" className="secondary" onClick={requestClose} disabled={busy}>
            Cancel
          </button>
        </div>
        <p className="text-sm">
          <Link href="/forgot-password">Forgotten your password?</Link>
        </p>
      </form>
    </dialog>
  );
}
