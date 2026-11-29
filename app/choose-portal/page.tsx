import { redirect } from "next/navigation";
import Link from "next/link";
import { labels } from "@/components/chrome";
import { viewer } from "@/lib/http";

export const dynamic = "force-dynamic";

const href: Record<string, string> = { admin: "/admin", client: "/client", student: "/student" };

export default async function ChoosePortalPage() {
  const user = await viewer();
  if (!user) redirect("/login");
  if (user.roles.length === 1) redirect(href[user.roles[0]]);
  return (
    <main className="mx-auto max-w-lg px-4 py-16">
      <div className="card grid gap-4">
        <h1 className="text-2xl font-semibold text-navy">Choose a portal</h1>
        <p>{user.name}, this account has more than one role.</p>
        <div className="grid gap-3">
          {user.roles.map((role) => (
            <Link key={role} href={href[role]} className="btn no-underline">
              {labels[role]} portal
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}
