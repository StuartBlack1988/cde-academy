/**
 * The public side of downloads: the Resources pages. Anyone can see what is on sale, with the
 * blurred previews; someone who owns a download sees its previews clear and is sent to their
 * Library instead of the cart. Buying is in pricing.ts, the admin's side in downloads.ts.
 */
import { type AppUser } from "../accounts";
import { admin } from "../db";
import { paths } from "../download-rules";
import { forLog, internal } from "../errors";
import { privateImageLinks, publicUrl } from "../storage";
import { type Tables } from "../database.types";

export type ResourceCard = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  priceCents: number;
  pages: number;
  /** The cover, else the first page's blurred preview, else none. */
  image: string | null;
  /** The person viewing already has it in their Library. */
  owned: boolean;
};

export type ResourceCategory = { name: string; slug: string; downloads: ResourceCard[] };

export type Resource = ResourceCard & {
  description: string;
  category: { name: string; slug: string } | null;
  /** Blurred for everyone, clear (short-lived signed links) for an owner. */
  previews: string[];
  /** Pages the previews show; the rest of the PDF isn't shown. */
  previewCount: number;
};

/** Public files are cached by address, so their address changes when the download does. */
export const versioned = (url: string, updatedAt: string) => `${url}?v=${encodeURIComponent(updatedAt)}`;

type ProductRow = Tables<"products">;

/** What can be bought: on sale, priced, with its PDF in place. */
function onSale(row: ProductRow): row is ProductRow & { slug: string; title: string; price_cents: number; page_count: number } {
  return row.active && row.slug !== null && row.title !== null && row.price_cents !== null && row.file_path !== null && row.page_count !== null;
}

function card(row: ProductRow & { slug: string; title: string; price_cents: number; page_count: number }, owned: Set<string>): ResourceCard {
  const image = row.cover_path
    ? versioned(publicUrl(row.cover_path), row.updated_at)
    : row.preview_count
      ? versioned(publicUrl(paths.blurredPreview(row.id, 1)), row.updated_at)
      : null;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    summary: row.summary ?? "",
    priceCents: row.price_cents,
    pages: row.page_count,
    image,
    owned: owned.has(row.id),
  };
}

/** The ids of the downloads this person owns (a live entitlement). */
async function ownedBy(user: AppUser | null, productIds: string[]): Promise<Set<string>> {
  if (!user || !productIds.length) return new Set();
  const { data, error } = await admin()
    .from("entitlements")
    .select("product_id")
    .eq("user_id", user.id)
    .in("product_id", productIds)
    .is("revoked_at", null);
  if (error) throw internal(error, "Could not load the resources.");
  return new Set((data ?? []).map((row) => row.product_id));
}

/** Everything on sale, by category in the admin's order; downloads with no category come last. */
export async function publishedResources(user: AppUser | null): Promise<ResourceCategory[]> {
  const [{ data: products, error }, { data: categories, error: categoriesError }] = await Promise.all([
    admin().from("products").select("*").eq("kind", "download").eq("active", true).order("sort").order("title"),
    admin().from("product_categories").select("id, name, slug").eq("kind", "download").order("sort").order("name"),
  ]);
  if (error || categoriesError) throw internal(error ?? categoriesError, "Could not load the resources.");
  const rows = (products ?? []).filter(onSale);
  const owned = await ownedBy(user, rows.map((row) => row.id));
  const groups = (categories ?? []).map((category) => ({
    name: category.name,
    slug: category.slug,
    downloads: rows.filter((row) => row.category_id === category.id).map((row) => card(row, owned)),
  }));
  const known = new Set((categories ?? []).map((category) => category.id));
  const other = rows.filter((row) => !row.category_id || !known.has(row.category_id)).map((row) => card(row, owned));
  if (other.length) groups.push({ name: "Other resources", slug: "other", downloads: other });
  return groups.filter((group) => group.downloads.length);
}

/** One download on sale, by its web address; null if there is none (or it is off sale). */
export async function publishedResource(slug: string, user: AppUser | null): Promise<Resource | null> {
  const { data: row, error } = await admin().from("products").select("*").eq("kind", "download").eq("slug", slug).maybeSingle();
  if (error) throw internal(error, "Could not load this resource.");
  if (!row || !onSale(row)) return null;
  const [owned, category] = await Promise.all([
    ownedBy(user, [row.id]),
    row.category_id
      ? admin()
          .from("product_categories")
          .select("name, slug")
          .eq("id", row.category_id)
          .maybeSingle()
          .then(({ data, error: categoryError }) => {
            if (categoryError) throw internal(categoryError, "Could not load this resource.");
            return data;
          })
      : Promise.resolve(null),
  ]);
  const isOwner = owned.has(row.id);
  const pages = Array.from({ length: row.preview_count }, (_, index) => index + 1);
  let previews = pages.map((page) => versioned(publicUrl(paths.blurredPreview(row.id, page)), row.updated_at));
  if (isOwner && pages.length) {
    // An owner sees the pages clear; if signing fails they still see the blurred ones.
    const clear = await privateImageLinks(pages.map((page) => paths.clearPreview(row.id, page))).catch((linkError) => {
      console.error("Signing preview links failed", forLog(linkError));
      return new Map<string, string>();
    });
    previews = pages.map((page, index) => clear.get(paths.clearPreview(row.id, page)) ?? previews[index]);
  }
  return {
    ...card(row, owned),
    description: row.description ?? "",
    category: category ?? null,
    previews,
    previewCount: row.preview_count,
  };
}
