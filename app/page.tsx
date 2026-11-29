import Link from "next/link";
import { PublicFooter, PublicHeader, rands } from "@/components/chrome";
import { isSupabaseConfigured } from "@/lib/db";
import { listPublishedCourses } from "@/lib/commerce";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const courses = isSupabaseConfigured() ? await listPublishedCourses().catch(() => []) : [];
  return (
    <>
      <PublicHeader />
      <main>
        <section className="bg-blue text-white">
          <div className="mx-auto max-w-5xl px-4 py-16">
            <p className="text-sm uppercase tracking-wide text-white/80">For health professionals</p>
            <h1 className="mt-2 max-w-3xl text-4xl font-semibold">Diabetes education you can start this week</h1>
            <p className="mt-4 max-w-2xl text-lg text-white/90">
              The CDE Academy Foundation Course is online, modular, and built for people who look after patients with diabetes.
            </p>
            <Link href={courses[0] ? `/courses/${courses[0].slug}` : "/register"} className="btn secondary mt-8 no-underline">
              View the course
            </Link>
          </div>
        </section>
        <section className="mx-auto grid max-w-5xl gap-4 px-4 py-10">
          <h2 className="text-2xl font-semibold text-navy">Courses</h2>
          {courses.length === 0 ? (
            <div className="card">
              <p>The course list will appear here once Supabase is connected and the Foundation Course is published.</p>
            </div>
          ) : (
            courses.map((course) => (
              <article key={course.slug} className="card">
                <h3 className="text-xl font-semibold text-navy">{course.title}</h3>
                <p className="mt-2">{course.summary}</p>
                <p className="mt-3 font-semibold">{rands(course.individualPriceCents)} for an individual</p>
                <Link href={`/courses/${course.slug}`} className="btn mt-4 no-underline">
                  See the course
                </Link>
              </article>
            ))
          )}
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
