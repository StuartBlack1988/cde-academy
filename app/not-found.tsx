import Link from "next/link";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { PageHero } from "@/components/ui";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <>
      <PublicHeader />
      <main id="main">
        <PageHero eyebrow="Page not found" title="We couldn't find that page" lead="The link may be old, or the page may have moved." />
        <div className="mx-auto flex max-w-6xl flex-wrap gap-3 px-4 py-10">
          <Link href="/" className="btn no-underline">
            Go to the home page
          </Link>
          <Link href="/login" className="btn secondary no-underline">
            Log in
          </Link>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
