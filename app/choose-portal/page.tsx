import { redirect } from "next/navigation";
import { ReferralGate } from "@/components/referral-gate";
import Link from "next/link";
import { PortalHeader, PublicFooter, labels } from "@/components/chrome";
import { viewer } from "@/lib/http";

export const metadata = { title: "Choose a portal" };

export const dynamic = "force-dynamic";

const href: Record<string, string> = { admin: "/admin", client: "/client", student: "/student" };

export default async function ChoosePortalPage() {
  const user = await viewer();
  if (!user) redirect("/login");
  // An admin who hasn't passed two-step sign-in this session: Admin is offered through /mfa.
  if (user.roles.length === 0) redirect(user.adminPending ? "/mfa" : "/profile");
  if (user.roles.length === 1 && !user.adminPending) redirect(href[user.roles[0]]);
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
          {user.adminPending ? (
            <Link href="/mfa?next=/admin" className="btn secondary no-underline">
              Admin portal (needs your authenticator code)
            </Link>
          ) : null}
        </div>
      </div>
    </main>
    <PublicFooter />
    </>
  );
}
