"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { ContactEmail } from "@/components/ui";

// Written by the register page. Only set in development, when no email is really sent.
const DEV_LINK_KEY = "cde-register-dev-link";

export default function CheckEmailPage() {
  const [devLink, setDevLink] = useState("");

  useEffect(() => {
    setDevLink(sessionStorage.getItem(DEV_LINK_KEY) ?? "");
  }, []);

  return (
    <>
      <PublicHeader />
      <main id="main" className="mx-auto max-w-md px-4 py-10">
        <div className="card grid gap-4">
          <h1 className="text-2xl font-semibold text-navy">Check your email</h1>
          <p>Check your email for a link to create your password and verify your email address.</p>
          <p className="text-sm text-ink/75">
            If that address already has an account, the email tells you how to log in instead. Nothing there? Check your spam
            folder, or contact <ContactEmail />.
          </p>
          {devLink ? (
            <p className="text-sm">
              Development link: <Link href={devLink}>continue</Link>
            </p>
          ) : null}
          <Link href="/login" className="btn justify-self-start">
            Go to log in
          </Link>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
