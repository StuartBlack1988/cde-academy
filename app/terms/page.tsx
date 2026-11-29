import { PublicFooter, PublicHeader } from "@/components/chrome";

export default function TermsPage() {
  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-3xl px-4 py-10">
        <article className="card grid gap-3">
          <h1 className="text-3xl font-semibold text-navy">Terms</h1>
          <p>Access to a course lasts for the number of months shown on the course page at the time you pay. For an organisation seat, that time starts when the invited person accepts the seat.</p>
          <p>Finishing the course ends TalentLMS access immediately. Running out of time does the same, until an extension is paid. A processed refund ends access for that person only.</p>
          <p>Unused seats must be accepted before the hold date on the purchase. After that they lapse.</p>
        </article>
      </main>
      <PublicFooter />
    </>
  );
}
