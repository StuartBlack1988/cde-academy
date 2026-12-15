import Link from "next/link";
import { rands } from "@/lib/format";
import { PublicFooter, months } from "@/components/chrome";
import { SiteHeader } from "@/components/site-header";
import { isSupabaseConfigured } from "@/lib/db";
import { listPublishedCourses } from "@/lib/commerce";
import { AwardIcon, CheckIcon, PlayIcon, QuoteIcon, ShieldIcon, UserIcon } from "@/components/icons";
import { Chip, SectionIntro, initials } from "@/components/ui";

export const dynamic = "force-dynamic";

type Course = Awaited<ReturnType<typeof listPublishedCourses>>[number];

export default async function HomePage({ searchParams }: { searchParams: Promise<{ account?: string }> }) {
  const { account } = await searchParams;
  const courses = isSupabaseConfigured() ? await listPublishedCourses().catch(() => []) : [];
  const featured = courses[0];
  const courseHref = featured ? `/courses/${featured.slug}` : "/register";
  const modules = featured?.landing.modules ?? [];
  const presenters = [...new Set(modules.map((module) => module.presenter))];
  const testimonials = featured?.landing.testimonials ?? [];

  return (
    <>
      <SiteHeader />
      {account === "deleted" ? (
        <p role="status" className="bg-mist px-4 py-3 text-center font-medium text-navy">
          Your account has been deleted. We&apos;ve emailed you a confirmation.
        </p>
      ) : null}
      <main id="main">
        <Hero course={featured} href={courseHref} moduleCount={modules.length} />

        {featured?.landing.accreditation ? (
          <section aria-label="Accreditation" className="border-b border-line bg-white">
            <div className="mx-auto flex max-w-6xl items-start gap-3 px-4 py-5 text-sm sm:items-center">
              <ShieldIcon className="mt-0.5 h-5 w-5 shrink-0 text-navy sm:mt-0" />
              <p>{featured.landing.accreditation}</p>
            </div>
          </section>
        ) : null}

        <section aria-labelledby="how-heading" className="mx-auto max-w-6xl px-4 py-16">
          <SectionIntro eyebrow="How it works" id="how-heading" title="From sign-up to certified, at your pace" />
          <ol className="mt-10 grid gap-6 md:grid-cols-3">
            {[
              {
                title: "Register and enrol",
                body: "Create an account and pay securely online. Access opens as soon as payment clears.",
                icon: <UserIcon />,
              },
              {
                title: "Learn on your schedule",
                body: "Work through short teaching modules, cases and assessments whenever it suits your clinic hours.",
                icon: <PlayIcon />,
              },
              {
                title: "Earn your CEUs",
                body: "Finish the summative assessment to complete the course and claim your continuing education units.",
                icon: <AwardIcon />,
              },
            ].map((step, index) => (
              <li key={step.title} className="card relative">
                <div className="flex items-center gap-3">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-mist text-navy">{step.icon}</span>
                  <span className="text-sm font-semibold text-ink/70">Step {index + 1}</span>
                </div>
                <h3 className="mt-4 text-lg font-semibold text-navy">{step.title}</h3>
                <p className="mt-2 text-ink/85">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="courses-heading" className="bg-white py-16">
          <div className="mx-auto max-w-6xl px-4">
            <SectionIntro eyebrow="Courses" id="courses-heading" title="Start with the foundations" />
            <div className="mt-10 grid gap-6">
              {courses.length === 0 ? (
                <div className="card">
                  <p>The course list will appear here once Supabase is connected and the Foundation Course is published.</p>
                </div>
              ) : (
                courses.map((course) => <CourseCard key={course.slug} course={course} />)
              )}
            </div>
          </div>
        </section>

        {presenters.length > 0 ? (
          <section aria-labelledby="faculty-heading" className="mx-auto max-w-6xl px-4 py-16">
            <SectionIntro
              eyebrow="Faculty"
              id="faculty-heading"
              title="Taught by clinicians who work in diabetes every day"
            />
            <ul className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {presenters.map((name) => (
                <li key={name} className="flex items-center gap-3 rounded-xl border border-line bg-white px-4 py-3">
                  <span
                    aria-hidden="true"
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-gradient-to-br from-navy to-blue text-sm font-semibold text-white"
                  >
                    {initials(name)}
                  </span>
                  <span className="font-medium">{name}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-labelledby="audience-heading" className="bg-mist py-16">
          <div className="mx-auto max-w-6xl px-4">
            <SectionIntro eyebrow="Who it's for" id="audience-heading" title="For individuals and whole teams" />
            <div className="mt-10 grid gap-6 md:grid-cols-2">
              <AudienceCard
                title="Individual health professionals"
                points={[
                  "Pay once and start straight away",
                  featured ? `${months(featured.accessMonths)} of access to every module` : "Access to every module",
                  "Extend your access if you need more time",
                ]}
                price={featured ? `${rands(featured.individualPriceCents)} per person` : undefined}
                cta={{ href: courseHref, label: "Enrol as an individual" }}
              />
              <AudienceCard
                title="Clinics, hospitals and organisations"
                points={[
                  "Buy a pool of seats in one payment",
                  "Invite your staff by email from your portal",
                  "Each person's access starts when they accept",
                ]}
                price={featured ? `${rands(featured.seatPriceCents)} per seat` : undefined}
                cta={{ href: "/register", label: "Set up an organisation" }}
              />
            </div>
          </div>
        </section>

        {testimonials.length > 0 ? (
          <section aria-labelledby="voices-heading" className="mx-auto max-w-6xl px-4 py-16">
            <SectionIntro eyebrow="From past learners" id="voices-heading" title="What health professionals say" />
            <div className="mt-10 grid gap-6 md:grid-cols-3">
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

        <section aria-labelledby="cta-heading" className="mx-auto max-w-6xl px-4">
          <div className="hero-bg on-dark relative overflow-hidden rounded-3xl px-6 py-12 text-white sm:px-12">
            <div aria-hidden="true" className="dot-grid absolute inset-0" />
            <div className="relative flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
              <div>
                <h2 id="cta-heading" className="text-2xl font-semibold sm:text-3xl">
                  Ready to strengthen your diabetes care?
                </h2>
                <p className="mt-2 text-white/85">Register today and start your first module this week.</p>
              </div>
              <div className="flex flex-wrap gap-3">
                <Link href="/register" className="btn secondary lg no-underline">
                  Register now
                </Link>
                <Link href={courseHref} className="btn ghost lg no-underline">
                  View the course
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>
      <PublicFooter />
    </>
  );
}

function Hero({ course, href, moduleCount }: { course?: Course; href: string; moduleCount: number }) {
  const facts = course
    ? [
        moduleCount ? { value: String(moduleCount), label: "modules" } : null,
        course.cpdPoints ? { value: String(course.cpdPoints), label: "CEUs" } : null,
        { value: String(course.accessMonths), label: course.accessMonths === 1 ? "month access" : "months access" },
      ].filter((fact): fact is { value: string; label: string } => fact !== null)
    : [];

  return (
    <section aria-labelledby="hero-heading" className="hero-bg on-dark relative overflow-hidden text-white">
      <div aria-hidden="true" className="dot-grid absolute inset-0" />
      <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 md:py-24 lg:grid-cols-[1.15fr_0.85fr]">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/10 px-3 py-1 text-sm font-medium text-white">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-sky" />
            For health professionals
          </p>
          <h1 id="hero-heading" className="mt-5 max-w-2xl text-4xl font-semibold leading-tight tracking-tight sm:text-5xl">
            Diabetes education you can <span className="text-sky">start this week</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg leading-relaxed text-white/90">
            The CDE Academy Foundation Course is online, modular, and built for people who look after patients with
            diabetes.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href={href} className="btn secondary lg no-underline">
              View the course
            </Link>
            <Link href="/register" className="btn ghost lg no-underline">
              Create an account
            </Link>
          </div>
        </div>

        {course ? (
          <aside aria-label="Course at a glance" className="rounded-2xl border border-white/20 bg-white/10 p-6 shadow-2xl backdrop-blur-sm">
            <p className="text-sm font-medium uppercase tracking-wider text-white/85">Featured course</p>
            <p className="mt-1 text-lg font-semibold leading-snug">{course.title}</p>
            <dl className="mt-6 grid grid-cols-3 gap-3">
              {facts.map((fact) => (
                <div key={fact.label} className="flex flex-col rounded-xl bg-white/10 px-3 py-4 text-center">
                  <dt className="text-xs text-white/80">{fact.label}</dt>
                  <dd className="order-first text-2xl font-semibold">{fact.value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-6 flex items-end justify-between gap-4 border-t border-white/20 pt-5">
              <div>
                <p className="text-sm text-white/80">Individual price</p>
                <p className="text-2xl font-semibold">{rands(course.individualPriceCents)}</p>
              </div>
              <p className="text-right text-sm text-white/80">Self-paced, fully online</p>
            </div>
          </aside>
        ) : null}
      </div>
    </section>
  );
}

function CourseCard({ course }: { course: Course }) {
  const modules = course.landing.modules ?? [];
  return (
    <article className="card lift grid gap-6 p-6 md:grid-cols-[1fr_auto] md:items-center md:p-8">
      <div>
        <div className="flex flex-wrap gap-2 text-sm">
          {modules.length ? <Chip>{modules.length} modules</Chip> : null}
          {course.cpdPoints ? <Chip>{course.cpdPoints} CEUs</Chip> : null}
          <Chip>{months(course.accessMonths)} access</Chip>
        </div>
        <h3 className="mt-4 text-2xl font-semibold text-navy">
          <Link href={`/courses/${course.slug}`} className="no-underline hover:underline">
            {course.title}
          </Link>
        </h3>
        <p className="mt-3 max-w-3xl text-ink/85">{course.summary}</p>
      </div>
      <div className="flex flex-col gap-3 md:min-w-52 md:border-l md:border-line md:pl-8">
        <p>
          <span className="block text-2xl font-semibold text-navy">{rands(course.individualPriceCents)}</span>
          <span className="text-sm text-ink/75">for an individual</span>
        </p>
        <Link href={`/courses/${course.slug}`} className="btn no-underline" aria-label={`See the course: ${course.title}`}>
          See the course
        </Link>
      </div>
    </article>
  );
}

function AudienceCard({
  title,
  points,
  price,
  cta,
}: {
  title: string;
  points: string[];
  price?: string;
  cta: { href: string; label: string };
}) {
  return (
    <div className="card lift flex flex-col p-6 md:p-8">
      <h3 className="text-xl font-semibold text-navy">{title}</h3>
      <ul className="mt-5 grid flex-1 gap-3">
        {points.map((point) => (
          <li key={point} className="flex gap-3">
            <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-navy" />
            <span>{point}</span>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-5">
        {price ? <p className="font-semibold text-navy">{price}</p> : <span />}
        <Link href={cta.href} className="btn secondary no-underline">
          {cta.label}
        </Link>
      </div>
    </div>
  );
}
