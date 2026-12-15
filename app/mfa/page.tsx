import { redirect } from "next/navigation";
import { PortalHeader, PublicFooter } from "@/components/chrome";
import { MfaForm } from "@/components/mfa-form";
import { viewer } from "@/lib/http";

export const metadata = { title: "Two-step sign-in" };

export const dynamic = "force-dynamic";

/** Only a path on this site, so the page can't be used to send people elsewhere. */
function safeNext(value: string | undefined): string {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : "/admin";
}

export default async function MfaPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const user = await viewer();
  if (!user) redirect("/login");
  const next = safeNext((await searchParams).next);
  if (!user.adminPending) redirect(user.roles.includes("admin") ? next : "/choose-portal");
  return (
    <>
      <PortalHeader title="Two-step sign-in" name={user.name} roles={[]} eyebrow="Admin portal" />
      <main id="main" className="mx-auto max-w-lg px-4 py-12">
        <MfaForm mode={user.adminPending} next={next} otherPortals={user.roles.length > 0} />
      </main>
      <PublicFooter />
    </>
  );
}
