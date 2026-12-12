import { PublicFooter, PublicHeader } from "@/components/chrome";
import { PageHero } from "@/components/ui";

export default function TermsPage() {
  return (
    <>
      <PublicHeader />
      <main id="main">
        <PageHero eyebrow="Legal" title="Terms" lead="How course access, seats and refunds work." />
        <div className="relative px-4">
        <article className="mx-auto -mt-6 grid max-w-3xl gap-4 rounded-2xl border border-line bg-white p-6 text-lg leading-relaxed shadow-sm sm:p-10">
          <p>Access to a course lasts for the number of months shown on the course page at the time you pay. For an organisation seat, that time starts when the invited person accepts the seat.</p>
          <p>Finishing the course ends TalentLMS access immediately. Running out of time does the same, until an extension is paid. A processed refund ends access for that person only.</p>
          <p>Unused seats must be accepted before the hold date on the purchase. After that they lapse.</p>
          <p className="border-t border-line pt-4 text-base text-ink/75">
            Questions? Email <a href="mailto:Academy@CDEDiabetes.co.za">Academy@CDEDiabetes.co.za</a>.
          </p>
        </article>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
