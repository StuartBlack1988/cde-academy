import Link from "next/link";
import { notFound } from "next/navigation";
import { PublicFooter, months } from "@/components/chrome";
import { SiteHeader } from "@/components/site-header";
import { ArrowRightIcon, BookIcon, CheckIcon, ClockIcon, QuoteIcon, ShieldIcon, UsersIcon } from "@/components/icons";
import { AddToCartButton } from "@/components/pay-form";
import { Notice, SectionIntro, initials } from "@/components/ui";
import { getPublishedCourse, refundAdminFeeCents } from "@/lib/commerce";
import { isSupabaseConfigured } from "@/lib/db";
import { rands } from "@/lib/format";
import { viewer } from "@/lib/http";
import { pricesIncludeVat } from "@/lib/xero";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  if (!isSupabaseConfigured()) return { title: "Course" };
  const course = await getPublishedCourse((await params).slug);
  return course ? { title: course.title, description: course.summary || undefined } : { title: "Course not found" };
}

type Course = NonNullable<Awaited<ReturnType<typeof getPublishedCourse>>>;
type Viewer = Awaited<ReturnType<typeof viewer>>;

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
  const [paysTax, refundFee] = await Promise.all([pricesIncludeVat(), refundAdminFeeCents()]);
  const modules = course.landing.modules ?? [];
  const testimonials = course.landing.testimonials ?? [];

  return (
    <>
      <SiteHeader />
      <main id="main">
        <section aria-labelledby="course-heading" className="hero-bg on-dark relative overflow-hidden text-white">
          <div aria-hidden="true" className="dot-grid absolute inset-0" />
          <div className="relative mx-auto grid max-w-6xl items-start gap-10 px-4 py-12 md:py-16 lg:grid-cols-[1fr_22rem]">
            <div>
              <Link href="/" className="inline-flex items-center gap-1 text-sm font-medium text-white/90 no-underline hover:text-white hover:underline">
                <span aria-hidden="true">←</span> All courses
              </Link>
              <h1 id="course-heading" className="mt-4 max-w-3xl text-3xl font-semibold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
                {course.title}
              </h1>
              <p className="mt-5 max-w-2xl text-lg leading-relaxed text-white/90">{course.summary}</p>
              <ul className="mt-8 flex flex-wrap gap-3 text-sm">
                {modules.length ? <HeroFact icon={<BookIcon className="h-5 w-5" />}>{modules.length} modules</HeroFact> : null}
                {course.cpdPoints ? <HeroFact icon={<ShieldIcon className="h-5 w-5" />}>{course.cpdPoints} CEUs</HeroFact> : null}
                <HeroFact icon={<ClockIcon className="h-5 w-5" />}>{months(course.accessMonths)} access</HeroFact>
              </ul>
            </div>

            <aside aria-label="Price and enrolment" className="rounded-2xl bg-white p-6 text-ink shadow-2xl ring-1 ring-black/5">
              <p className="text-sm font-medium text-ink/75">Individual price</p>
              <p className="mt-1 text-3xl font-semibold text-navy">{rands(course.individualPriceCents)}</p>
              <p className="mt-1 text-sm text-ink/75">{paysTax ? "Includes VAT. " : ""}One payment, no subscription.</p>
              <ul className="mt-5 grid gap-2 text-sm">
                <Included>{months(course.accessMonths)} of access, starting today</Included>
                <Included>Self-paced and fully online</Included>
                {course.cpdPoints ? <Included>{course.cpdPoints} CEUs on completion</Included> : null}
              </ul>
              <div className="mt-6 grid gap-3">
                <PrimaryAction course={course} user={user} />
                <a href="#buy" className="text-center text-sm font-semibold">
                  Buying for a team? See seat pricing
                </a>
              </div>
            </aside>
          </div>
        </section>

        <div className="mx-auto grid max-w-6xl gap-16 px-4 py-16">
          {query.cancelled ? <Notice>Payment was cancelled. You can try again when you are ready.</Notice> : null}

          {course.landing.overview || course.landing.accreditation ? (
            <section aria-labelledby="about-heading" className="grid gap-8 lg:grid-cols-[1fr_22rem]">
              <div>
                <SectionIntro eyebrow="About this course" id="about-heading" title="Practical training for everyday diabetes care" />
                {course.landing.overview ? <p className="mt-5 max-w-3xl text-lg leading-relaxed">{course.landing.overview}</p> : null}
              </div>
              {course.landing.accreditation ? (
                <div className="card flex gap-3 self-start border-navy/20 bg-mist">
                  <ShieldIcon className="mt-0.5 h-6 w-6 shrink-0 text-navy" />
                  <div>
                    <h3 className="font-semibold text-navy">Accreditation</h3>
                    <p className="mt-1 text-sm leading-relaxed">{course.landing.accreditation}</p>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {modules.length ? (
            <section aria-labelledby="modules-heading">
              <SectionIntro
                eyebrow="Curriculum"
                id="modules-heading"
                title={`${modules.length} modules, taught by practising clinicians`}
              />
              <ol className="mt-8 grid gap-3 sm:grid-cols-2">
                {modules.map((module, index) => (
                  <li key={`${index}-${module.title}`} className="flex items-start gap-4 rounded-xl border border-line bg-white p-4">
                    <span
                      aria-hidden="true"
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-mist text-sm font-semibold tabular-nums text-navy"
                    >
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <div className="min-w-0">
                      <p className="font-semibold leading-snug text-navy">
                        <span className="sr-only">Module {index + 1}: </span>
                        {module.title}
                      </p>
                      {module.presenter ? (
                        <p className="mt-2 flex items-center gap-2 text-sm text-ink/80">
                          <span
                            aria-hidden="true"
                            className="grid h-6 w-6 place-items-center rounded-full bg-gradient-to-br from-navy to-blue text-[0.65rem] font-semibold text-white"
                          >
                            {initials(module.presenter)}
                          </span>
                          <span>
                            <span className="sr-only">Presented by </span>
                            {module.presenter}
                          </span>
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}

          {testimonials.length ? (
            <section aria-labelledby="voices-heading">
              <SectionIntro eyebrow="From past learners" id="voices-heading" title="What health professionals say" />
              <div className="mt-8 grid gap-6 md:grid-cols-3">
                {testimonials.map((item) => (
                  <figure key={item.name} className="card flex flex-col">
                    <QuoteIcon className="h-7 w-7 text-bright" />
                    <blockquote className="mt-3 flex-1 text-lg leading-relaxed">{item.quote}</blockquote>
                    <figcaption className="mt-5 border-t border-line pt-4 text-sm">
                      <span className="block font-semibold text-navy">{item.name}</span>
                      <span className="text-ink/75">{item.role}</span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          ) : null}

          <section id="buy" aria-labelledby="buy-heading" className="scroll-mt-24">
            <SectionIntro
              eyebrow="Register and pay"
              id="buy-heading"
              title="Choose how you'd like to enrol"
              lead={paysTax ? "All prices include VAT." : undefined}
            />
            <div className="mt-8 grid gap-6 md:grid-cols-2">
              <div className="card flex flex-col p-6 md:p-8">
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-mist text-navy">
                    <BookIcon />
                  </span>
                  <h3 className="text-xl font-semibold text-navy">For yourself</h3>
                </div>
                <p className="mt-4 text-3xl font-semibold text-navy">{rands(course.individualPriceCents)}</p>
                <ul className="mt-5 grid flex-1 gap-3">
                  <Included>Pay now and access starts immediately</Included>
                  <Included>{months(course.accessMonths)} to work through every module</Included>
                  <Included>Need more time? Extend for {rands(course.extensionPriceCents)} per month</Included>
                  <Included>
                    Refundable until you finish, less {refundFee ? `a ${rands(refundFee)} admin fee and ` : ""}
                    {rands(course.extensionPriceCents)} per month used. <Link href="/terms#refunds">Refund policy</Link>
                  </Included>
                </ul>
                <div className="mt-6">
                  <PrimaryAction course={course} user={user} />
                </div>
              </div>
              <div className="card flex flex-col p-6 md:p-8">
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-mist text-navy">
                    <UsersIcon />
                  </span>
                  <h3 className="text-xl font-semibold text-navy">For your organisation</h3>
                </div>
                <p className="mt-4 text-3xl font-semibold text-navy">
                  {rands(course.seatPriceCents)} <span className="text-base font-medium text-ink/75">per seat</span>
                </p>
                <ul className="mt-5 grid flex-1 gap-3">
                  <Included>Buy a pool of seats, then invite people by email</Included>
                  <Included>Each seat&rsquo;s {course.accessMonths}-month clock starts when that person accepts</Included>
                  <Included>Extensions are {rands(course.extensionPriceCents)} per person per month</Included>
                </ul>
                <div className="mt-6">
                  {user?.roles.includes("client") ? (
                    <Link className="btn secondary no-underline" href={`/client?buy=${course.slug}`}>
                      Buy seats in the organisation portal
                    </Link>
                  ) : (
                    <Link className="btn secondary no-underline" href="/register">
                      Register an organisation
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}

function PrimaryAction({ course, user }: { course: Course; user: Viewer }) {
  // Signed out too: the cart keeps the course until they log in or register.
  if (!user || user.roles.includes("student")) {
    return <AddToCartButton line={{ lineType: "enrolment", courseSlug: course.slug }} accessibleLabel={`Add ${course.title} to your cart`} />;
  }
  return (
    <Link className="btn w-full gap-2 no-underline" href="/register">
      Register to buy <ArrowRightIcon className="h-4 w-4" />
    </Link>
  );
}

function HeroFact({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-4 py-2 font-medium">
      {icon}
      {children}
    </li>
  );
}

function Included({ children }: { children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-navy" />
      <span>{children}</span>
    </li>
  );
}
