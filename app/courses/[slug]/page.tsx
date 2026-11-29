import Link from "next/link";
import { notFound } from "next/navigation";
import { PublicFooter, PublicHeader, rands } from "@/components/chrome";
import { PayButton } from "@/components/pay-form";
import { getPublishedCourse } from "@/lib/commerce";
import { isSupabaseConfigured } from "@/lib/db";
import { viewer } from "@/lib/http";
import { pricesIncludeVat } from "@/lib/xero";

export const dynamic = "force-dynamic";

export default async function CoursePage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ cancelled?: string }>;
}) {
  if (!isSupabaseConfigured()) notFound();
  const { slug } = await params;
  const query = await searchParams;
  const course = await getPublishedCourse(slug);
  if (!course) notFound();
  const user = await viewer();
  const paysTax = await pricesIncludeVat();
  return (
    <>
      <PublicHeader />
      <main className="mx-auto grid max-w-5xl gap-6 px-4 py-10">
        {query.cancelled ? <p className="card">Payment was cancelled. You can try again when you are ready.</p> : null}
        <section className="rounded-2xl bg-blue px-6 py-10 text-white">
          <p className="text-sm uppercase tracking-wide text-white/80">{course.cpdPoints} CPD points</p>
          <h1 className="mt-2 text-4xl font-semibold">{course.title}</h1>
          <p className="mt-4 max-w-3xl text-lg">{course.summary}</p>
          <p className="mt-6 text-2xl font-semibold">{rands(course.individualPriceCents)}</p>
          <p className="text-sm text-white/80">
            {course.accessMonths} months of access. Organisations pay {rands(course.seatPriceCents)} per seat.
            {paysTax ? " Price includes VAT." : ""}
          </p>
        </section>
        <section className="card">
          <h2 className="text-xl font-semibold text-navy">About this course</h2>
          <p className="mt-3">{course.landing.overview}</p>
          <p className="mt-3">{course.landing.accreditation}</p>
        </section>
        <section className="card">
          <h2 className="text-xl font-semibold text-navy">Modules</h2>
          <ol className="mt-4 grid gap-2">
            {(course.landing.modules ?? []).map((module, index) => (
              <li key={module.title}>
                {index + 1}. {module.title}
                <span className="text-ink/70"> — {module.presenter}</span>
              </li>
            ))}
          </ol>
        </section>
        <section className="grid gap-3 md:grid-cols-3">
          {(course.landing.testimonials ?? []).map((item) => (
            <blockquote key={item.name} className="card">
              <p>“{item.quote}”</p>
              <footer className="mt-3 text-sm font-semibold">
                {item.name}, {item.role}
              </footer>
            </blockquote>
          ))}
        </section>
        <section className="card" id="buy">
          <h2 className="text-xl font-semibold text-navy">Register and pay</h2>
          <p className="mt-2">Individuals pay now and access starts immediately. Organisations buy seats, then invite people. A seat clock starts when that person accepts.</p>
          <p className="mt-2">An extension is {rands(course.extensionPriceCents)} per person per month.</p>
          <div className="mt-4 flex flex-wrap gap-3">
            {user?.roles.includes("student") ? (
              <PayButton label="Pay and start" endpoint="/api/checkout" body={{ courseSlug: course.slug, kind: "individual", quantity: 1 }} />
            ) : (
              <Link className="btn no-underline" href="/register">
                Register to buy
              </Link>
            )}
            {user?.roles.includes("client") ? (
              <Link className="btn secondary no-underline" href="/client#seats">
                Buy seats in the client portal
              </Link>
            ) : null}
          </div>
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
