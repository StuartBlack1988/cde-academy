import Link from "next/link";
import { PublicFooter } from "@/components/chrome";
import { SiteHeader } from "@/components/site-header";
import { PageHero } from "@/components/ui";
import { formatDateLong } from "@/lib/format";
import { INFORMATION_REGULATOR, PRIVACY_VERSION, RESPONSIBLE_PARTY, versionDate } from "@/lib/legal";

export const metadata = { title: "Privacy" };

const updated = formatDateLong(`${versionDate(PRIVACY_VERSION)}T12:00:00Z`);

/**
 * Who receives personal information from us, what, why and where. Keep in step with docs/popia-operators.md.
 * The retention periods quoted below come from lib/retention.ts: change both together.
 */
const RECIPIENTS: { name: string; what: string; why: string; where: string }[] = [
  {
    name: "Supabase",
    what: "Everything listed above (names, emails and registration numbers are encrypted before they reach it), and the downloads with your own copies",
    why: "Our database, login service and file storage",
    where: "Ireland (European Union)",
  },
  {
    name: "Vercel",
    what: "Every page request, including your IP address, while it is handled",
    why: "Hosts this website",
    where: "Ireland (European Union), with a worldwide delivery network; Vercel Inc. is a US company",
  },
  {
    name: "TalentLMS (Epignosis)",
    what: "Learners' name, email address and course progress",
    why: "Delivers the course content",
    where: "Outside South Africa",
  },
  {
    name: "HPCSA (Health Professions Council of South Africa)",
    what: "Name, HPCSA number, the course completed and its CEUs, for learners who give an HPCSA number",
    why: "Our weekly submission of CEUs for learners who completed a course",
    where: "South Africa",
  },
  {
    name: "Payfast",
    what: "Payer's name, email address and the amount",
    why: "Takes card and EFT payments. Card details go to Payfast only, never to us",
    where: "South Africa",
  },
  {
    name: "Xero",
    what: "Payer's or organisation's name, billing email address and VAT number, on invoices and credit notes",
    why: "Our accounting system",
    where: "United States",
  },
  {
    name: "Resend",
    what: "Your email address and the content of the emails we send you",
    why: "Sends account, payment and course emails",
    where: "United States",
  },
];

export default function PrivacyPage() {
  const party = RESPONSIBLE_PARTY;
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero eyebrow="Legal" title="Privacy notice" lead="What we keep about you, why, who else sees it, and your rights under POPIA." />
        <div className="relative px-4">
          <article className="mx-auto -mt-6 grid max-w-3xl gap-8 rounded-2xl border border-line bg-white p-6 text-lg leading-relaxed shadow-sm sm:p-10">
            <p className="text-base text-ink/75">Last updated {updated}.</p>

            <section aria-labelledby="who-heading" className="grid gap-3">
              <h2 id="who-heading" className="text-2xl font-semibold text-navy">
                Who we are
              </h2>
              <p>
                CDE Academy is run by {party.legalName} (registration number {party.registrationNumber}), {party.address}. Under the Protection of
                Personal Information Act, 2013 (POPIA) we are the responsible party for the personal information described here.
              </p>
              <p>
                Our Information Officer is {party.informationOfficer.name}. Contact them at{" "}
                <a href={`mailto:${party.informationOfficer.email}`}>{party.informationOfficer.email}</a> about anything in this notice.
              </p>
            </section>

            <section aria-labelledby="what-heading" className="grid gap-3">
              <h2 id="what-heading" className="text-2xl font-semibold text-navy">
                What we collect and why
              </h2>
              <ul className="grid list-disc gap-2 pl-6">
                <li>
                  <strong>Account details:</strong> your name, email address and username, so you can log in and we can contact you about your
                  account. Required: without them we can&apos;t give you an account.
                </li>
                <li>
                  <strong>Password:</strong> stored by our login service only as a one-way hash. We never see it.
                </li>
                <li>
                  <strong>Organisation details</strong> (organisation accounts): the organisation&apos;s name, billing email address and, if it has one,
                  VAT number, for invoices.
                </li>
                <li>
                  <strong>Professional registration numbers</strong> (HPCSA and Nursing Council): optional, for your CPD credits. When you complete a
                  course, we include your name, HPCSA number, the course and its CEUs in our weekly submission to the HPCSA, and your completion
                  email gives you both numbers and the course details so you can apply for nursing CPD points yourself. We use them for nothing
                  else.
                </li>
                <li>
                  <strong>Course activity:</strong> when you started, how far you have got, whether you finished, time spent and when your access
                  ends, read from TalentLMS. We use this to run your access, work out refunds and, for organisation seats, report to your
                  organisation.
                </li>
                <li>
                  <strong>Purchases and refunds:</strong> what was bought, for whom, the amount, and the Payfast payment reference. We keep these for
                  accounting and tax.
                </li>
                <li>
                  <strong>Downloads:</strong> the PDFs you bought and your own copy of each, which carries your name, email address and order
                  number on every page; when you accepted the Digital content licence; and each time you download a copy, with a one-way hash of
                  the IP address it came from. We use these to give you your copies, decide refunds (a download can&apos;t be refunded once you have
                  downloaded it) and notice a copy being shared.
                </li>
                <li>
                  <strong>&ldquo;How did you hear about us?&rdquo;:</strong> optional. Used only in totals, to see which channels work.
                </li>
                <li>
                  <strong>Course feedback:</strong> optional. When you complete a course we ask once for star ratings of the course and of CDE
                  Academy, comments and a short testimonial; you can answer any of them or skip. Our team uses them to improve the courses. It
                  sees your ratings and comments without your name, and your testimonial with your name. We publish your testimonial, with your
                  name, only if you tick the box that allows it, and we stop publishing or delete it when you ask.
                </li>
                <li>
                  <strong>Technical data:</strong> your IP address, and records of actions such as sign-ins, role changes, payments, refunds and
                  who opened or downloaded whose details, kept to protect accounts, stop abuse and investigate problems. Rate limits store only a
                  one-way hash of the IP address.
                </li>
              </ul>
              <p>
                We don&apos;t collect special personal information such as health information, and we don&apos;t use your information for advertising
                or sell it. The course is for health professionals, not for anyone under 18.
              </p>
            </section>

            <section aria-labelledby="basis-heading" className="grid gap-3">
              <h2 id="basis-heading" className="text-2xl font-semibold text-navy">
                Why we may process it
              </h2>
              <p>POPIA section 11 allows us to process your information because:</p>
              <ul className="grid list-disc gap-2 pl-6">
                <li>it is needed to provide the course you, or your organisation, paid for (the contract);</li>
                <li>the law requires it, for example tax records of invoices and refunds;</li>
                <li>
                  it serves a legitimate interest: keeping accounts secure, stopping fraud and, for organisation seats, letting the organisation
                  follow the training it paid for.
                </li>
              </ul>
              <p>
                When you register or accept a seat, you tick to confirm you have read this notice and the{" "}
                <Link href="/terms">Terms</Link>. You can object to processing based on legitimate interest by emailing us (see Your rights below).
              </p>
            </section>

            <section aria-labelledby="org-heading" className="grid gap-3">
              <h2 id="org-heading" className="text-2xl font-semibold text-navy">
                If an organisation gave you a seat
              </h2>
              <p>
                An organisation that buys seats gives us your name and email address so we can invite you. Once you accept, its organisation admins
                can see, for that course only: your name, email address, when you started, your progress and completion, how your progress compares
                with the time you have (on track, behind or at risk), when your access ends and any extensions. They can download this as a report.
                They can&apos;t see your password, your other courses or anything you bought yourself.
              </p>
              <p>
                The &ldquo;on track&rdquo;, &ldquo;behind&rdquo; and &ldquo;at risk&rdquo; labels are worked out automatically from your progress and
                the time used. They are for information only. We don&apos;t make decisions about you from them.
              </p>
            </section>

            <section aria-labelledby="share-heading" className="grid gap-3">
              <h2 id="share-heading" className="text-2xl font-semibold text-navy">
                Who else receives it
              </h2>
              <p>
                These organisations receive personal information from us. All except the HPCSA are service providers (operators, in POPIA&apos;s
                terms): each may use your information only to provide its service to us, and must keep it secure. The HPCSA receives CEU
                submissions as the body that records them.
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-base">
                  <thead>
                    <tr className="border-b border-line">
                      <th scope="col" className="py-2 pr-4">Provider</th>
                      <th scope="col" className="py-2 pr-4">What it receives</th>
                      <th scope="col" className="py-2 pr-4">Why</th>
                      <th scope="col" className="py-2">Where</th>
                    </tr>
                  </thead>
                  <tbody>
                    {RECIPIENTS.map((row) => (
                      <tr key={row.name} className="border-b border-line align-top">
                        <th scope="row" className="py-2 pr-4 font-semibold">{row.name}</th>
                        <td className="py-2 pr-4">{row.what}</td>
                        <td className="py-2 pr-4">{row.why}</td>
                        <td className="py-2">{row.where}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>
                Our administrators can see account, course and payment details to run the site and help you. We share information with others only
                when the law requires it.
              </p>
            </section>

            <section aria-labelledby="abroad-heading" className="grid gap-3">
              <h2 id="abroad-heading" className="text-2xl font-semibold text-navy">
                Information sent outside South Africa
              </h2>
              <p>
                As the table shows, most of our providers store or handle information outside South Africa, mainly in the European Union and the
                United States. POPIA section 72 allows this because it is needed to provide the service you asked for, and because each provider is
                bound by an agreement, or by law that gives protection like POPIA&apos;s (such as the EU&apos;s GDPR), to keep it secure and use it only
                for us.
              </p>
            </section>

            <section aria-labelledby="keep-heading" className="grid gap-3">
              <h2 id="keep-heading" className="text-2xl font-semibold text-navy">
                How long we keep it
              </h2>
              <ul className="grid list-disc gap-2 pl-6">
                <li>Account and course details, and your downloads with your own copies: while your account is open.</li>
                <li>An account whose password was never set (so it was never used) is removed after 30 days.</li>
                <li>
                  When you delete your account (Profile, Delete account): your name, email address, registration numbers, referral answer and
                  feedback comments and testimonial are removed straight away (star ratings stay in the course totals, with the link to you removed), your
                  copies of downloads are deleted, and your TalentLMS record is anonymised.
                </li>
                <li>
                  Payments, invoices and refunds: five years after the transaction, as the Tax Administration Act requires. Invoices in Xero keep the
                  name and email address they were issued to.
                </li>
                <li>
                  A seat invitation that lapsed or was cancelled: your name and email address are removed from it after 90 days. Checkouts that were
                  never paid are deleted after 90 days, and items left in your cart 90 days after you last changed them.
                </li>
                <li>
                  The IP address hash recorded with each download: two years. A refunded download&apos;s copy is deleted when the refund is
                  recorded.
                </li>
                <li>Records of sign-ins: one year. Other records of actions on the site, which include payments and refunds: five years.</li>
                <li>Hosting and email delivery logs: kept by Vercel and Resend for their own short retention periods.</li>
              </ul>
            </section>

            <section aria-labelledby="security-heading" className="grid gap-3">
              <h2 id="security-heading" className="text-2xl font-semibold text-navy">
                How we protect it
              </h2>
              <p>
                Names, email addresses, billing emails and registration numbers are encrypted (AES-256) in our database. Links in our emails work once
                and expire. Pages are served only over HTTPS, idle sessions end after 15 minutes, and repeated sign-in attempts are slowed down. Only our
                administrators, and an organisation&apos;s admins for their own learners, can see other people&apos;s details. Administrators sign in
                with a password and a code from an authenticator app, and each time they open or download someone&apos;s details it is recorded. If a breach puts your information at risk, we will tell you and the Information
                Regulator as POPIA section 22 requires.
              </p>
            </section>

            <section aria-labelledby="cookies-heading" className="grid gap-3">
              <h2 id="cookies-heading" className="text-2xl font-semibold text-navy">
                Cookies
              </h2>
              <p>
                We set only the cookies needed for signing in and for ending idle sessions. We don&apos;t use analytics, advertising or tracking
                cookies.
              </p>
            </section>

            <section aria-labelledby="rights-heading" className="grid gap-3">
              <h2 id="rights-heading" className="text-2xl font-semibold text-navy">
                Your rights
              </h2>
              <p>Under POPIA you may:</p>
              <ul className="grid list-disc gap-2 pl-6">
                <li>
                  ask whether we hold information about you, and for a copy of it (you can download it yourself from your Profile, under Account);
                </li>
                <li>ask us to correct information that is wrong or out of date (you can change your name and email address on your Profile);</li>
                <li>ask us to delete information we no longer need, or delete your account yourself from your Profile;</li>
                <li>object to processing based on legitimate interest;</li>
                <li>complain to the Information Regulator.</li>
              </ul>
              <p>
                Email <a href={`mailto:${party.informationOfficer.email}`}>{party.informationOfficer.email}</a>. We may need to confirm who you are,
                and we reply within 30 days. You can also ask for our PAIA manual, which explains how to request records.
              </p>
              <p>
                The {INFORMATION_REGULATOR.name}:{" "}
                <a href={INFORMATION_REGULATOR.website} target="_blank" rel="noopener">
                  {INFORMATION_REGULATOR.website.replace("https://", "")}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                . Complaints: <a href={`mailto:${INFORMATION_REGULATOR.complaintsEmail}`}>{INFORMATION_REGULATOR.complaintsEmail}</a>. Enquiries:{" "}
                <a href={`mailto:${INFORMATION_REGULATOR.enquiriesEmail}`}>{INFORMATION_REGULATOR.enquiriesEmail}</a>.
              </p>
            </section>

            <section aria-labelledby="changes-heading" className="grid gap-3">
              <h2 id="changes-heading" className="text-2xl font-semibold text-navy">
                Changes to this notice
              </h2>
              <p>
                When we change this notice in a way that matters, we update the date at the top and ask you to accept the new version the next time you
                log in.
              </p>
            </section>
          </article>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
