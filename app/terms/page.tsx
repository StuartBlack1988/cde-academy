import Link from "next/link";
import { PublicFooter } from "@/components/chrome";
import { SiteHeader } from "@/components/site-header";
import { PageHero } from "@/components/ui";
import { refundAdminFeeCents } from "@/lib/commerce";
import { isSupabaseConfigured } from "@/lib/db";
import { refundQuote } from "@/lib/refund-math";

// Rendered on each visit, so the refund admin fee below is always the one set in the admin profile.
export const dynamic = "force-dynamic";

const money = (cents: number) =>
  `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

export default async function TermsPage() {
  const fee = isSupabaseConfigured() ? await refundAdminFeeCents().catch(() => 0) : 0;
  // A worked example using the current fee.
  const example = { paidCents: 782000, monthPriceCents: 150000, monthsUsed: 2 };
  const refund = refundQuote({ ...example, adminFeeCents: fee }).refundableCents;
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero eyebrow="Legal" title="Terms" lead="How course access, seats and refunds work." />
        <div className="relative px-4">
          <article className="mx-auto -mt-6 grid max-w-3xl gap-8 rounded-2xl border border-line bg-white p-6 text-lg leading-relaxed shadow-sm sm:p-10">
            <section aria-labelledby="access-heading" className="grid gap-3">
              <h2 id="access-heading" className="text-2xl font-semibold text-navy">
                Course access
              </h2>
              <p>
                Access to a course lasts for the number of months shown on the course page at the time you pay. For an organisation seat, that time
                starts when the invited person accepts the seat.
              </p>
              <p>
                Finishing the course ends TalentLMS access immediately. Running out of time does the same, until an extension is paid. A processed
                refund ends access for that person only.
              </p>
            </section>

            <section aria-labelledby="seats-heading" className="grid gap-3">
              <h2 id="seats-heading" className="text-2xl font-semibold text-navy">
                Organisation seats
              </h2>
              <p>Unused seats must be accepted before the hold date on the purchase. After that they lapse.</p>
            </section>

            <section id="refunds" aria-labelledby="refunds-heading" className="grid scroll-mt-24 gap-3">
              <h2 id="refunds-heading" className="text-2xl font-semibold text-navy">
                Refund policy
              </h2>
              <p>
                You can ask for a refund on a course you bought for yourself, from the Student portal, until you have completed it. A course you
                have completed (100%) cannot be refunded. Seats bought by an organisation are not refunded through the site; the organisation
                can contact us.
              </p>
              <p>Your refund is worked out from what you have used:</p>
              <ul className="grid list-disc gap-2 pl-6">
                <li>We start from what you paid for the course and any extensions you bought for it.</li>
                <li>
                  {fee ? (
                    <>
                      We keep an admin fee of <strong>{money(fee)}</strong>, which is not refundable.
                    </>
                  ) : (
                    <>There is currently no admin fee. If one is introduced, it is shown here and on each course page, and it is not refundable.</>
                  )}
                </li>
                <li>
                  We keep the course&apos;s monthly extension price for each month you have used it. Use is counted from the first time you open the
                  course, and part of a month counts as a full month. If you have never opened the course, no months are charged.
                </li>
                <li>The rest is refunded to you.</li>
              </ul>
              <p className="rounded-xl bg-mist px-4 py-3 text-base">
                For example: you paid {money(example.paidCents)}
                {fee ? `, the admin fee is ${money(fee)}` : ""} and the extension price is {money(example.monthPriceCents)} a month. You first
                opened the course 5 weeks ago, which counts as {example.monthsUsed} months. Your refund is {money(example.paidCents)}
                {fee ? ` − ${money(fee)}` : ""} − ({example.monthsUsed} × {money(example.monthPriceCents)}) = {money(refund)}.
              </p>
              <p>
                When you ask, the Student portal shows the amount worked out at that moment before you confirm. An administrator reviews each
                request. Approved refunds are paid back through Payfast to the way you paid, and your access to the course ends when the refund is
                processed. Until then your access stays open.
              </p>
            </section>

            <p className="border-t border-line pt-4 text-base text-ink/75">
              Questions? Email <a href="mailto:Academy@CDEDiabetes.co.za">Academy@CDEDiabetes.co.za</a>. See also our{" "}
              <Link href="/privacy">privacy policy</Link>.
            </p>
          </article>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
