import Link from "next/link";
import { PublicFooter } from "@/components/chrome";
import { SiteHeader } from "@/components/site-header";
import { ContactEmail, PageHero } from "@/components/ui";
import { formatDateLong, randsInText } from "@/lib/format";
import { refundAdminFeeCents, refundMaxProgressPercent, seatHoldTerms } from "@/lib/commerce";
import { isSupabaseConfigured } from "@/lib/db";
import { TERMS_VERSION, versionDate } from "@/lib/legal";
import { refundQuote } from "@/lib/refund-math";

export const metadata = { title: "Terms" };

// Rendered on each visit, so the fees and hold lengths below are always the ones set in the admin profile.
export const dynamic = "force-dynamic";

const updated = formatDateLong(`${versionDate(TERMS_VERSION)}T12:00:00Z`);

const money = randsInText;

export default async function TermsPage() {
  const configured = isSupabaseConfigured();
  const [fee, hold, refundLimit] = await Promise.all([
    configured ? refundAdminFeeCents().catch(() => 0) : 0,
    configured ? seatHoldTerms().catch(() => null) : null,
    configured ? refundMaxProgressPercent().catch(() => 100) : 100,
  ]);
  const months = (count: number) => `${count} ${count === 1 ? "month" : "months"}`;
  // A worked example using the current fee.
  const example = { paidCents: 782000, monthPriceCents: 150000, monthsUsed: 2 };
  const refund = refundQuote({ ...example, adminFeeCents: fee }).refundableCents;
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero eyebrow="Legal" title="Terms" lead="How course access, seats, downloads and refunds work." />
        <div className="relative px-4">
          <article className="mx-auto -mt-6 grid max-w-3xl gap-8 rounded-2xl border border-line bg-white p-6 text-lg leading-relaxed shadow-sm sm:p-10">
            <p className="text-base text-ink/75">Last updated {updated}.</p>

            <section aria-labelledby="agreement-heading" className="grid gap-3">
              <h2 id="agreement-heading" className="text-2xl font-semibold text-navy">
                Agreeing to these terms
              </h2>
              <p>
                These terms apply to everyone who uses CDE Academy. You accept them by ticking the box when you register or accept a seat. If we
                change them in a way that matters, we update the date above and ask you to accept the new version the next time you log in. If you
                don&apos;t accept, you can still delete your account from your Profile.
              </p>
            </section>

            <section aria-labelledby="account-heading" className="grid gap-3">
              <h2 id="account-heading" className="text-2xl font-semibold text-navy">
                Your account
              </h2>
              <ul className="list-disc space-y-2 pl-6">
                <li>Give your real name and an email address that you use. Course certificates and invoices show them.</li>
                <li>
                  Keep your password to yourself. An account and its course access are for one person and can&apos;t be shared or passed on.
                </li>
                <li>Tell us straight away at <ContactEmail /> if you think someone else has used your account.</li>
                <li>
                  You can delete your account at any time from your Profile. Any open course access ends then, and it is not refunded, so ask for a
                  refund first if you want one.
                </li>
              </ul>
            </section>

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
              <p>
                An extension adds its months to the date access ends, at the course&apos;s monthly extension price. If access has already ended,
                the months start from the day the extension is paid for, so you always get the full period
                {hold?.lapsedExtensionFeeCents ? (
                  <>
                    , and a once-off admin fee of <strong>{money(hold.lapsedExtensionFeeCents)}</strong> is added for each learner. That fee is not
                    refundable
                  </>
                ) : null}
                . The new end date and the total are shown before you pay.
              </p>
            </section>

            <section id="seats" aria-labelledby="seats-heading" className="grid scroll-mt-24 gap-3">
              <h2 id="seats-heading" className="text-2xl font-semibold text-navy">
                Organisation seats and seat holds
              </h2>
              <p>
                Seats an organisation buys are held for it until a hold date
                {hold ? `, ${months(hold.holdMonths)} after the purchase` : ""}. The hold date is shown on the Seats tab of the organisation
                portal.
              </p>
              <p>
                A seat must be accepted before its hold date. After that, seats that were never assigned can no longer be given out, and invitations
                that have not been accepted lapse. Seats that were already accepted are not affected: those learners keep their access for the
                course&apos;s full access period.
              </p>
              <h3 className="text-xl font-semibold text-navy">Extending or reinstating a seat hold</h3>
              <ul className="list-disc space-y-2 pl-6">
                <li>
                  An organisation admin with the Buy seats permission can extend the hold for a course from the Seats tab
                  {hold ? `, by ${months(hold.extensionMonths)} each time` : ""}, in the last month before the hold date.
                </li>
                <li>
                  After the hold date has passed, the hold can be reinstated from the same tab, on the same terms as an extension. The seats are
                  held again as soon as it is paid.
                </li>
                <li>
                  An extension covers every seat for that course that has not been taken up yet: seats never assigned, and seats invited but not yet
                  accepted. Accepted seats are not part of it.
                </li>
                <li>
                  {hold && (hold.feeCents || hold.reinstatementFeeCents) ? (
                    <>
                      An extension costs a once-off admin fee of <strong>{hold.feeCents ? money(hold.feeCents) : "nothing"}</strong>, and a
                      reinstatement <strong>{hold.reinstatementFeeCents ? money(hold.reinstatementFeeCents) : "nothing"}</strong>, however many seats
                      it covers. A fee is paid through Payfast, and the new hold date applies once the payment is confirmed. Fees are not refundable.
                    </>
                  ) : (
                    <>
                      Extensions and reinstatements currently carry no fee. If an admin fee is introduced, it is shown here and on the Seats tab
                      before you extend or reinstate, and it is charged once each time, however many seats it covers.
                    </>
                  )}
                </li>
                <li>
                  An extension counts on from the current hold date. A reinstatement counts from the day it is paid, however long ago the hold
                  lapsed, so you always get the full period you paid for.
                </li>
              </ul>
            </section>

            <section aria-labelledby="org-duties-heading" className="grid gap-3">
              <h2 id="org-duties-heading" className="text-2xl font-semibold text-navy">
                Organisations and the people they invite
              </h2>
              <p>When an organisation admin invites a learner or another admin, the organisation confirms that:</p>
              <ul className="list-disc space-y-2 pl-6">
                <li>it may share that person&apos;s name and email address with us for this purpose;</li>
                <li>
                  it uses the progress reports only to manage the training it paid for, keeps them secure, and shares them only with people in the
                  organisation who need them.
                </li>
              </ul>
              <p>
                We tell each invited person who shared their details and what the organisation will see. Learners on organisation seats can read what
                that covers in our <Link href="/privacy#org-heading">Privacy notice</Link>.
              </p>
            </section>

            <section id="refunds" aria-labelledby="refunds-heading" className="grid scroll-mt-24 gap-3">
              <h2 id="refunds-heading" className="text-2xl font-semibold text-navy">
                Refund policy
              </h2>
              <p>
                {refundLimit >= 100 ? (
                  <>
                    You can ask for a refund on a course you bought for yourself, from the Student portal, until you have completed it. A course you
                    have completed (100%) cannot be refunded.
                  </>
                ) : (
                  <>
                    You can ask for a refund on a course you bought for yourself, from the Student portal, until you have completed more than{" "}
                    <strong>{refundLimit}%</strong> of it. After that the course cannot be refunded. A request you
                    made in time still stands if you carry on with the course while we process it.
                  </>
                )}{" "}
                Seats bought by an organisation are not refunded through the site; the organisation can contact us. After a refund you can buy the
                course again; it starts afresh, as a new purchase.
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
              <p>
                Downloads are different: once you have downloaded one, it can&apos;t be refunded unless it is faulty or not as described. See the{" "}
                <a href="#licence">Digital content licence</a>.
              </p>
            </section>

            <section id="licence" aria-labelledby="licence-heading" className="grid scroll-mt-24 gap-3">
              <h2 id="licence-heading" className="text-2xl font-semibold text-navy">
                Digital content licence
              </h2>
              <p>
                This applies to the downloads sold on our Resources pages (&ldquo;Content&rdquo;). You accept it by ticking the box when you pay
                for one.
              </p>
              <ol className="grid list-decimal gap-3 pl-6">
                <li>
                  <strong>Ownership.</strong> The Content is owned by CDE Academy or its licensors and protected by copyright. You buy a licence
                  to use it, not the Content itself.
                </li>
                <li>
                  <strong>Your licence.</strong> When you pay, we give you a personal, non-exclusive, non-transferable, revocable licence to use
                  the Content you bought for your own professional education and, for patient-facing material, with your own patients or clients
                  in the course of their care.
                </li>
                <li>
                  <strong>What you may do.</strong> You may keep downloads on your own devices and print copies for your own use. You may give a
                  printed copy of patient-facing material to a patient or client you are treating, for that patient&apos;s own use.
                </li>
                <li>
                  <strong>What you may not do.</strong> You may not, in whole or in part: share, send, upload, post or otherwise make the Content
                  available to anyone else (including colleagues, your practice, employer, students or other professionals); sell, resell, rent
                  or sub-license it; copy it into other materials, websites, courses or presentations; remove or hide the licence watermark or
                  copyright notices; or share your account.
                </li>
                <li>
                  <strong>One person.</strong> Each licence is for the one person who bought it, even when an organisation pays. A practice or
                  organisation that wants several people to use Content needs a licence for each person. Email <ContactEmail /> about an organisation
                  licence.
                </li>
                <li>
                  <strong>Watermarks and records.</strong> Your copy is marked with your name, email address and order number. We record each
                  download to protect the Content.
                </li>
                <li>
                  <strong>Breach.</strong> If you break this licence, we may end your access to the Content without a refund, and we may take
                  legal action.
                </li>
                <li>
                  <strong>Refunds.</strong> Because a download can&apos;t be returned, it is not refundable once you have downloaded it, unless it
                  is faulty or not as described. Until you download it, ask us by email for a refund.
                </li>
              </ol>
              <p>Your downloads stay in your Library for as long as you keep your account.</p>
            </section>

            <section aria-labelledby="privacy-heading" className="grid gap-3">
              <h2 id="privacy-heading" className="text-2xl font-semibold text-navy">
                Your personal information
              </h2>
              <p>
                We handle your personal information as our <Link href="/privacy">Privacy notice</Link> describes, under the Protection of Personal
                Information Act, 2013. It explains what we keep, who receives it (some of it outside South Africa), how long we keep it, and your
                rights.
              </p>
            </section>

            <p className="border-t border-line pt-4 text-base text-ink/75">
              Questions? Email <ContactEmail />. See also our{" "}
              <Link href="/privacy">privacy policy</Link>.
            </p>
          </article>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
