"use client";

import Link from "next/link";
import { useEffect } from "react";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { ContactEmail, PageHero } from "@/components/ui";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <>
    <PublicHeader />
    <main id="main">
      <PageHero
        eyebrow="Something went wrong"
        title="This page didn't load"
        lead={
          <>
            Please try again. If it keeps happening, email <ContactEmail />.
          </>
        }
      />
      <div className="mx-auto flex max-w-6xl flex-wrap gap-3 px-4 py-10">
        <button type="button" onClick={reset}>
          Try again
        </button>
        <Link href="/" className="btn secondary no-underline">
          Go to the home page
        </Link>
      </div>
      {error.digest ? <p className="mx-auto max-w-6xl px-4 text-sm text-ink/70">Reference: {error.digest}</p> : null}
    </main>
    <PublicFooter />
    </>
  );
}
