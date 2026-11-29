import { PublicFooter, PublicHeader } from "@/components/chrome";

export default function DisclaimerPage() {
  return (
    <>
      <PublicHeader />
      <main className="mx-auto max-w-3xl px-4 py-10">
        <article className="card grid gap-3">
          <h1 className="text-3xl font-semibold text-navy">Disclaimer</h1>
          <p>
            Course material supports clinical learning. It does not replace the judgement of the health professional caring for a person, or the rules of the professional council they belong to.
          </p>
        </article>
      </main>
      <PublicFooter />
    </>
  );
}
