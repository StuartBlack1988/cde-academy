"use client";

import Link from "next/link";
import type { LibraryItem } from "@/lib/commerce/library";
import { formatDate } from "@/lib/format";
import { useSubmit } from "@/lib/use-submit";
import { ContactEmail, FormStatus } from "./ui";

/** The person's downloads, each with a button that fetches a short-lived link to their own copy. */
export function LibraryPanel({ items }: { items: LibraryItem[] }) {
  return (
    <section aria-labelledby="library-heading" className="card">
      <h2 id="library-heading" className="text-xl font-semibold text-navy">
        Your Library
      </h2>
      <p className="mt-1 text-sm text-ink/80">
        Your downloads, yours to keep. Each copy carries your name and order number: use it yourself and print it for your own patients, but please
        don&rsquo;t share the file. A problem with a download, or a question about a refund? Email <ContactEmail />.
      </p>
      {items.length ? (
        <ul className="mt-6 grid gap-4 sm:grid-cols-2">
          {items.map((item) => (
            <LibraryEntry key={item.id} item={item} />
          ))}
        </ul>
      ) : (
        <p className="mt-6">
          Nothing here yet. <Link href="/resources">Browse the resources</Link>.
        </p>
      )}
    </section>
  );
}

function LibraryEntry({ item }: { item: LibraryItem }) {
  const { post, busy, error } = useSubmit();
  return (
    <li className="flex gap-4 rounded-xl border border-line bg-white p-4">
      <div className="h-28 w-20 shrink-0 overflow-hidden rounded-md border border-line bg-mist">
        {item.image ? (
          // Storage images, already sized when they were made; next/image adds nothing here.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={item.image} alt="" className="h-full w-full object-cover object-top" />
        ) : null}
      </div>
      <div className="grid min-w-0 flex-1 content-start gap-1">
        <h3 className="font-semibold leading-snug text-navy">
          {item.slug ? (
            <Link href={`/resources/${item.slug}`} className="no-underline hover:underline">
              {item.title}
            </Link>
          ) : (
            item.title
          )}
        </h3>
        <p className="text-sm text-ink/80">
          PDF{item.pages ? `, ${item.pages === 1 ? "1 page" : `${item.pages} pages`}` : ""} · Order {item.orderNumber} · {formatDate(item.grantedAt)}
        </p>
        <div className="mt-2">
          {item.ready ? (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              aria-busy={busy}
              aria-label={busy ? undefined : `Download ${item.title}`}
              onClick={async () => {
                const reply = await post<{ url: string }>("/api/library", { action: "download", id: item.id });
                // The link is good for a minute; the browser saves the file and the page stays.
                if (reply?.url) window.location.assign(reply.url);
              }}
            >
              {busy ? "Preparing…" : "Download"}
            </button>
          ) : (
            <p className="text-sm">Your copy is being prepared. It&rsquo;s usually ready within a few minutes.</p>
          )}
          <FormStatus error={error} className="mt-1 text-sm" />
        </div>
      </div>
    </li>
  );
}
