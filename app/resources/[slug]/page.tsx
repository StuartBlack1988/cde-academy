import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PublicFooter } from "@/components/chrome";
import { SiteHeader } from "@/components/site-header";
import { ArrowRightIcon, BookIcon, CheckIcon, ShieldIcon } from "@/components/icons";
import { AddToCartButton } from "@/components/pay-form";
import { SectionIntro } from "@/components/ui";
import { publishedResource, type Resource } from "@/lib/commerce";
import { isSupabaseConfigured } from "@/lib/db";
import { rands } from "@/lib/format";
import { configuredOrigin, viewer } from "@/lib/http";
import { pricesIncludeVat } from "@/lib/xero";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  if (!isSupabaseConfigured()) return { title: "Resource" };
  const download = await publishedResource((await params).slug, null);
  return download ? { title: download.title, description: download.summary || undefined } : { title: "Resource not found" };
}

const priceText = (cents: number) => (cents ? rands(cents) : "Free");
const pagesText = (pages: number) => (pages === 1 ? "1 page" : `${pages} pages`);

export default async function ResourcePage({ params }: { params: Promise<{ slug: string }> }) {
  if (!isSupabaseConfigured()) notFound();
  const { slug } = await params;
  const user = await viewer();
  const download = await publishedResource(slug, user);
  if (!download) notFound();
  const [paysTax, requestHeaders] = await Promise.all([pricesIncludeVat(), headers()]);
  const paragraphs = download.description.split(/\n\s*\n/).map((text) => text.trim()).filter(Boolean);

  return (
    <>
      <SiteHeader />
      <ProductData download={download} nonce={requestHeaders.get("x-nonce") ?? undefined} origin={configuredOrigin()} />
      <main id="main">
        <section aria-labelledby="resource-heading" className="hero-bg on-dark relative overflow-hidden text-white">
          <div aria-hidden="true" className="dot-grid absolute inset-0" />
          <div className="relative mx-auto grid max-w-6xl items-start gap-10 px-4 py-12 md:py-16 lg:grid-cols-[1fr_22rem]">
            <div>
              <Link
                href={download.category ? `/resources#${download.category.slug}` : "/resources"}
                className="inline-flex items-center gap-1 text-sm font-medium text-white/90 no-underline hover:text-white hover:underline"
              >
                <span aria-hidden="true">←</span> {download.category ? download.category.name : "All resources"}
              </Link>
              <h1 id="resource-heading" className="mt-4 max-w-3xl text-3xl font-semibold leading-tight tracking-tight sm:text-4xl lg:text-5xl">
                {download.title}
              </h1>
              {download.summary ? <p className="mt-5 max-w-2xl text-lg leading-relaxed text-white/90">{download.summary}</p> : null}
              <ul className="mt-8 flex flex-wrap gap-3 text-sm">
                <HeroFact icon={<BookIcon className="h-5 w-5" />}>PDF, {pagesText(download.pages)}</HeroFact>
                <HeroFact icon={<ShieldIcon className="h-5 w-5" />}>Yours to keep</HeroFact>
              </ul>
            </div>

            <aside aria-label="Price" className="rounded-2xl bg-white p-6 text-ink shadow-2xl ring-1 ring-black/5">
              <p className="text-sm font-medium text-ink/75">Price</p>
              <p className="mt-1 text-3xl font-semibold text-navy">{priceText(download.priceCents)}</p>
              {download.priceCents ? <p className="mt-1 text-sm text-ink/75">{paysTax ? "Includes VAT. " : ""}One payment.</p> : null}
              <ul className="mt-5 grid gap-2 text-sm">
                <Included>Download it straight after paying, and again whenever you need it</Included>
                <Included>Your copy carries your name and order number</Included>
                <Included>Print it for your own patients</Included>
              </ul>
              <div className="mt-6">
                <PrimaryAction download={download} />
              </div>
            </aside>
          </div>
        </section>

        <div className="mx-auto grid max-w-6xl gap-16 px-4 py-16">
          {download.previews.length ? (
            <section aria-labelledby="preview-heading">
              <SectionIntro
                eyebrow="Look inside"
                id="preview-heading"
                title={download.owned ? "The first pages" : "A blurred look at the first pages"}
                lead={download.owned ? undefined : "Buy it to read every page."}
              />
              <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {download.previews.map((src, index) => (
                  <li key={src}>
                    <figure className="overflow-hidden rounded-xl border border-line bg-white shadow-sm">
                      {/* Storage images, already sized when they were made; next/image adds nothing here. */}
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={src}
                        alt={download.owned ? `Page ${index + 1}` : `Page ${index + 1}, blurred`}
                        className="aspect-[1/1.414] w-full object-cover object-top"
                        loading="lazy"
                      />
                      <figcaption className="border-t border-line px-4 py-2 text-sm text-ink/80">Page {index + 1}</figcaption>
                    </figure>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {paragraphs.length ? (
            <section aria-labelledby="about-heading">
              <SectionIntro eyebrow="About this resource" id="about-heading" title="What's in it" />
              <div className="mt-5 grid max-w-3xl gap-4 text-lg leading-relaxed">
                {paragraphs.map((text, index) => (
                  <p key={index}>{text}</p>
                ))}
              </div>
            </section>
          ) : null}

          <section aria-labelledby="licence-heading" className="card max-w-3xl border-navy/20 bg-mist">
            <h2 id="licence-heading" className="text-xl font-semibold text-navy">
              Using your copy
            </h2>
            <ul className="mt-4 grid gap-3">
              <Included>Your copy is for you. You may print it and give printed copies to your own patients, for their own use.</Included>
              <Included>Please don&rsquo;t share the file, or copies of it, with colleagues, a practice or online.</Included>
              <Included>
                Once you have downloaded it, it can&rsquo;t be refunded, unless it is faulty or not as described.{" "}
                <Link href="/terms">Terms</Link>
              </Included>
            </ul>
          </section>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}

function PrimaryAction({ download }: { download: Resource }) {
  if (download.owned) {
    return (
      <Link className="btn w-full gap-2 no-underline" href="/library">
        Open in your Library <ArrowRightIcon className="h-4 w-4" />
      </Link>
    );
  }
  // Signed out too: the cart keeps it until they log in or register.
  return <AddToCartButton line={{ lineType: "download", productId: download.id }} accessibleLabel={`Add ${download.title} to your cart`} />;
}

/** Product structured data for search engines. Not run as a script, but it carries the nonce like any other. */
function ProductData({ download, nonce, origin }: { download: Resource; nonce?: string; origin: string }) {
  // Without APP_URL there is no trustworthy address (never the Host header), so it is left out.
  const url = origin ? `${origin}/resources/${download.slug}` : undefined;
  const data = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: download.title,
    description: download.summary || undefined,
    image: download.image ?? undefined,
    category: download.category?.name,
    url,
    offers: {
      "@type": "Offer",
      price: (download.priceCents / 100).toFixed(2),
      priceCurrency: "ZAR",
      availability: "https://schema.org/InStock",
      url,
    },
  };
  // "<" is escaped so no text in the data can close the script element. Browsers hide a nonce
  // once the page has loaded, so React would otherwise report the attribute as changed.
  return (
    <script
      type="application/ld+json"
      nonce={nonce}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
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
