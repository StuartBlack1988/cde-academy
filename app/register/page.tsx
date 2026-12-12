"use client";

import Link from "next/link";
import { useState } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";

export default function RegisterPage() {
  const [role, setRole] = useState<"student" | "client">("student");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [devLink, setDevLink] = useState("");

  return (
    <>
      <PublicHeader />
      <main id="main" className="mx-auto max-w-md px-4 py-10">
        <form
          className="card grid gap-3"
          onSubmit={async (event) => {
            event.preventDefault();
            setError("");
            setMessage("");
            const form = new FormData(event.currentTarget);
            const response = await fetch("/api/auth/register", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                role,
                name: form.get("name"),
                email: form.get("email"),
                username: form.get("username"),
                password: form.get("password") || undefined,
                organisationName: form.get("organisationName") || undefined,
              }),
            });
            const json = (await response.json()) as { error?: string; message?: string; devLink?: string };
            if (!response.ok) {
              setError(json.error ?? "Could not register");
              return;
            }
            setMessage(json.message ?? "Check your email.");
            setDevLink(json.devLink ?? "");
          }}
        >
          <h1 className="text-2xl font-semibold text-navy">Register</h1>
          <p>Choose Client if you are registering an organisation. Choose Student if you are learning yourself. Admin accounts are invited.</p>
          <div className="flex gap-2">
            <button type="button" className={role === "student" ? "" : "secondary"} onClick={() => setRole("student")}>
              Student
            </button>
            <button type="button" className={role === "client" ? "" : "secondary"} onClick={() => setRole("client")}>
              Client
            </button>
          </div>
          <div>
            <label htmlFor="name">Full name</label>
            <input id="name" name="name" required />
          </div>
          <div>
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" required />
          </div>
          <div>
            <label htmlFor="username">Username</label>
            <input id="username" name="username" required minLength={3} />
          </div>
          {role === "client" ? (
            <div>
              <label htmlFor="organisationName">Organisation name</label>
              <input id="organisationName" name="organisationName" required />
            </div>
          ) : null}
          <div>
            <label htmlFor="password">Current password, if this email already has an account</label>
            <input id="password" name="password" type="password" autoComplete="current-password" />
          </div>
          {error ? <p className="field-error">{error}</p> : null}
          {message ? <p>{message}</p> : null}
          {devLink ? (
            <p>
              Development link: <Link href={devLink}>set your password</Link>
            </p>
          ) : null}
          <button type="submit">Create account</button>
          <p className="text-sm">
            Already registered? <Link href="/login">Log in</Link>
          </p>
        </form>
      </main>
      <PublicFooter />
    </>
  );
}
