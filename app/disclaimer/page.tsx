import { PublicFooter } from "@/components/chrome";
import { SiteHeader } from "@/components/site-header";
import { PageHero } from "@/components/ui";

export const metadata = { title: "Disclaimer" };

export default function DisclaimerPage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero eyebrow="Legal" title="Disclaimer" lead="How to use the course material." />
        <div className="relative px-4">
        <article className="mx-auto -mt-6 grid max-w-3xl gap-4 rounded-2xl border border-line bg-white p-6 text-lg leading-relaxed shadow-sm sm:p-10">
          <p>
            Course material supports clinical learning. It does not replace the judgement of the health professional caring for a person, or the rules of the professional council they belong to.
          </p>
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
