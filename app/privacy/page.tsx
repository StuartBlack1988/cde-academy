import { PublicFooter } from "@/components/chrome";
import { SiteHeader } from "@/components/site-header";
import { PageHero } from "@/components/ui";

export const metadata = { title: "Privacy" };

export default function PrivacyPage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero eyebrow="Legal" title="Privacy" lead="What we keep about you, and who else sees it." />
        <div className="relative px-4">
        <article className="mx-auto -mt-6 grid max-w-3xl gap-4 rounded-2xl border border-line bg-white p-6 text-lg leading-relaxed shadow-sm sm:p-10">
          <p>
            CDE Academy keeps the name, email, username, and organisation details needed to sell a course, provide a login, and show progress. Passwords are stored only by the authentication service, as a hash. Names and email addresses are encrypted in the database.
          </p>
          <p>
            Payment card details are collected by Payfast, not by this site. Invoices are created in Xero. Course access is provided through TalentLMS, which receives the learner’s name and email so they can be enrolled. We do not send them a TalentLMS password.
          </p>
          <p>
            You can ask <a href="mailto:Academy@CDEDiabetes.co.za">Academy@CDEDiabetes.co.za</a> what we hold about you and ask for a correction.
          </p>
        </article>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
