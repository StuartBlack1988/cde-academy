import Link from "next/link";
import { PublicFooter } from "@/components/chrome";
import { SiteHeader } from "@/components/site-header";
import { Badge, PageHero, SectionIntro } from "@/components/ui";
import { publishedResources, type ResourceCard, type ResourceCategory } from "@/lib/commerce";
import { isSupabaseConfigured } from "@/lib/db";
import { rands } from "@/lib/format";
import { viewer } from "@/lib/http";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Resources",
  description: "PDF guides and patient hand-outs on diabetes care, from CDE Academy.",
};

export default async function ResourcesPage() {
  const user = await viewer();
  const categories: ResourceCategory[] = isSupabaseConfigured() ? await publishedResources(user) : [];

  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHero
          eyebrow="Resources"
          title="Guides and hand-outs for diabetes care"
          lead="PDFs to keep. Each copy carries your name, and you may print it for your own patients."
        />
        <div className="mx-auto grid max-w-6xl gap-16 px-4 py-16">
          {categories.length ? (
            categories.map((category) => (
              <section key={category.slug} id={category.slug} aria-labelledby={`${category.slug}-heading`} className="scroll-mt-24">
                <SectionIntro id={`${category.slug}-heading`} title={category.name} />
                <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                  {category.downloads.map((download) => (
                    <ResourceTile key={download.id} download={download} />
                  ))}
                </ul>
              </section>
            ))
          ) : (
            <p className="text-lg">There are no resources on sale yet. Please come back soon.</p>
          )}
        </div>
      </main>
      <PublicFooter />
    </>
  );
}

function ResourceTile({ download }: { download: ResourceCard }) {
  return (
    <li className="card flex flex-col overflow-hidden p-0">
      <div className="aspect-[4/3] overflow-hidden border-b border-line bg-mist">
        {download.image ? (
          // Storage images, already sized when they were made; next/image adds nothing here.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={download.image} alt="" className="h-full w-full object-cover object-top" loading="lazy" />
        ) : null}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="text-lg font-semibold leading-snug text-navy">
          <Link href={`/resources/${download.slug}`} className="no-underline hover:underline">
            {download.title}
          </Link>
        </h3>
        {download.summary ? <p className="mt-2 flex-1 text-sm leading-relaxed">{download.summary}</p> : <div className="flex-1" />}
        <p className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            <span className="text-lg font-semibold text-navy">{download.priceCents ? rands(download.priceCents) : "Free"}</span>
            <span className="text-ink/75"> · PDF, {download.pages === 1 ? "1 page" : `${download.pages} pages`}</span>
          </span>
          {download.owned ? <Badge tone="success">In your Library</Badge> : null}
        </p>
      </div>
    </li>
  );
}
