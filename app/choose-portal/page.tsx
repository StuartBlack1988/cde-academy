import { redirect } from "next/navigation";
import { ReferralGate } from "@/components/referral-gate";
import Link from "next/link";
import { PortalHeader, PublicFooter, labels } from "@/components/chrome";
import { ownsDownloads } from "@/lib/commerce";
import { viewer } from "@/lib/http";

export const metadata = { title: "Choose a portal" };

export const dynamic = "force-dynamic";

const href: Record<string, string> = { admin: "/admin", client: "/client", student: "/student" };

export default async function ChoosePortalPage() {
  const user = await viewer();
  if (!user) redirect("/login");
  // Roles that need two-step sign-in and haven't had it this session are offered through /mfa.
  // No portal: the Library is their home (it holds what they bought).
  if (user.roles.length === 0) redirect(user.mfaPending ? "/mfa" : "/library");
  if (user.roles.length === 1 && !user.mfaPending) redirect(href[user.roles[0]]);
  const hasLibrary = await ownsDownloads(user.id);
  return (
    <>
    <PortalHeader title="Choose a portal" name={user.name} roles={[]} eyebrow={`Welcome, ${user.name}`} />
    <ReferralGate />
    <main id="main" className="mx-auto max-w-lg px-4 py-12">
      <div className="card grid gap-4">
        <h2 className="text-xl font-semibold text-navy">Where would you like to go?</h2>
        <p>This account has more than one role.</p>
        <div className="grid gap-3">
          {user.roles.map((role) => (
            <Link key={role} href={href[role]} className="btn no-underline">
              {labels[role]} portal
            </Link>
          ))}
          {hasLibrary ? (
            <Link href="/library" className="btn secondary no-underline">
              Your Library
            </Link>
          ) : null}
          {user.mfaHeld.map((role) => (
            <Link key={role} href={`/mfa?next=${href[role]}`} className="btn secondary no-underline">
              {labels[role]} portal (needs your authenticator code)
            </Link>
          ))}
        </div>
      </div>
    </main>
    <PublicFooter />
    </>
  );
}
