import Link from "next/link";
import { redirect } from "next/navigation";
import { PortalHeader, PublicFooter } from "@/components/chrome";
import { LibraryPanel } from "@/components/library";
import { ReferralGate } from "@/components/referral-gate";
import { Notice } from "@/components/ui";
import { cartCount, libraryFor } from "@/lib/commerce";
import { viewer } from "@/lib/http";

export const metadata = { title: "Your Library" };

export const dynamic = "force-dynamic";

// The Library for anyone signed in, whatever their roles: the receipt links here, and it is
// home for an account with no portal. Students and organisation admins also have it as a tab.
export default async function LibraryPage() {
  const user = await viewer();
  if (!user) redirect("/login?next=/library");
  if (user.mfaPending && user.roles.length === 0) redirect("/mfa?next=/library");
  const [items, count] = await Promise.all([libraryFor(user), cartCount(user, undefined)]);
  return (
    <>
      <PortalHeader title="Library" name={user.name} roles={user.roles} cartCount={count} />
      <ReferralGate />
      <main id="main" className="mx-auto grid max-w-6xl gap-4 px-4 py-8">
        {user.roles.length === 0 ? (
          <Notice>
            To take a course or buy seats for an organisation, add a portal from <Link href="/profile">your profile</Link>.
          </Notice>
        ) : null}
        <LibraryPanel items={items} />
      </main>
      <PublicFooter />
    </>
  );
}
