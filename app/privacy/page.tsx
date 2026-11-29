import { PublicFooter, PublicHeader } from "@/components/chrome";

export default function PrivacyPage() {
  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-3xl px-4 py-10">
        <article className="card grid gap-3">
          <h1 className="text-3xl font-semibold text-navy">Privacy</h1>
          <p>
            CDE Academy keeps the name, email, username, and organisation details needed to sell a course, provide a login, and show progress. Passwords are stored only by the authentication service, as a hash. Names and email addresses are encrypted in the database.
          </p>
          <p>
            Payment card details are collected by Payfast, not by this site. Invoices are created in Xero. Course access is provided through TalentLMS, which receives the learner’s name and email so they can be enrolled. We do not send them a TalentLMS password.
          </p>
          <p>You can ask Academy@CDEDiabetes.co.za what we hold about you and ask for a correction.</p>
        </article>
      </main>
      <PublicFooter />
    </>
  );
}
