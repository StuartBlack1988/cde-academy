/**
 * The admin's side of downloads: the list, the editor, the PDF upload and its previews, covers
 * and categories. Files go from the admin's browser straight to Storage through signed upload
 * addresses (Vercel's requests are too small for a PDF); the server then checks what arrived
 * before using it. Buying is in pricing.ts and provisioning.ts.
 */
import { type AppUser } from "../accounts";
import { assertRole } from "./shared";
import { admin } from "../db";
import { looksLikePdf, MAX_PDF_BYTES, paths, PREVIEW_PAGES, PRIVATE_BUCKET, PUBLIC_BUCKET, slugFor, uploadProblem } from "../download-rules";
import { forLog, internal } from "../errors";
import { fileSize, privateImageLinks, privateLink, publicUrl, readFile, removeFiles, uploadAddress } from "../storage";
import { inspectPdf } from "../watermark";

export type AdminDownloadCategory = { id: string; name: string; slug: string; sort: number; downloads: number };

export type AdminDownload = {
  id: string;
  title: string;
  slug: string;
  categoryId: string | null;
  summary: string;
  description: string;
  priceCents: number | null;
  active: boolean;
  sort: number;
  /** The PDF in use, if one has been uploaded. */
  file: { bytes: number; pages: number } | null;
  previewCount: number;
  /** Clear previews (signed, short-lived) and the blurred ones the public sees. */
  previews: { clear: string | null; blurred: string }[];
  cover: string | null;
  /** Paid copies. */
  sales: number;
  updatedAt: string;
};

/** Public files are cached by address, so their address changes when the download does. */
const fresh = (url: string, updatedAt: string) => `${url}?v=${encodeURIComponent(updatedAt)}`;

export async function adminDownloads(): Promise<{ downloads: AdminDownload[]; categories: AdminDownloadCategory[] }> {
  const [{ data: products, error }, { data: categories, error: categoriesError }, { data: sold, error: soldError }] = await Promise.all([
    admin().from("products").select("*").eq("kind", "download").order("sort").order("title"),
    admin().from("product_categories").select("id, name, slug, sort").eq("kind", "download").order("sort").order("name"),
    admin().from("orders").select("product_id").eq("type", "download_purchase").eq("status", "paid"),
  ]);
  if (error || categoriesError || soldError) throw internal(error ?? categoriesError ?? soldError, "Could not load the downloads.");
  const sales = new Map<string, number>();
  for (const row of sold ?? []) if (row.product_id) sales.set(row.product_id, (sales.get(row.product_id) ?? 0) + 1);
  const clearPaths = (products ?? []).flatMap((row) => Array.from({ length: row.preview_count }, (_, index) => paths.clearPreview(row.id, index + 1)));
  const clear = await privateImageLinks(clearPaths).catch((linkError) => {
    console.error("Signing preview links failed", forLog(linkError));
    return new Map<string, string>();
  });
  const downloads = (products ?? []).map((row) => ({
    id: row.id,
    title: row.title ?? "",
    slug: row.slug ?? "",
    categoryId: row.category_id,
    summary: row.summary ?? "",
    description: row.description ?? "",
    priceCents: row.price_cents,
    active: row.active,
    sort: row.sort,
    file: row.file_path && row.page_count ? { bytes: Number(row.file_bytes ?? 0), pages: row.page_count } : null,
    previewCount: row.preview_count,
    previews: Array.from({ length: row.preview_count }, (_, index) => ({
      clear: clear.get(paths.clearPreview(row.id, index + 1)) ?? null,
      blurred: fresh(publicUrl(paths.blurredPreview(row.id, index + 1)), row.updated_at),
    })),
    cover: row.cover_path ? fresh(publicUrl(row.cover_path), row.updated_at) : null,
    sales: sales.get(row.id) ?? 0,
    updatedAt: row.updated_at,
  }));
  const counts = new Map<string, number>();
  for (const download of downloads) if (download.categoryId) counts.set(download.categoryId, (counts.get(download.categoryId) ?? 0) + 1);
  return { downloads, categories: (categories ?? []).map((row) => ({ ...row, downloads: counts.get(row.id) ?? 0 })) };
}

export type DownloadInput = {
  title: string;
  slug: string;
  categoryId: string | null;
  summary: string;
  description: string;
  priceCents: number | null;
  active: boolean;
  sort: number;
};

function saveProblem(error: { code?: string; message?: string }): Error {
  if (error.code === "23505") return new Error("Another download already uses that web address. Choose another.");
  if (error.message?.includes("products_download_file")) return new Error("Upload the PDF before putting this on sale.");
  return internal(error, "Could not save the download.");
}

/** Adds a download (off sale until it has its PDF and a price). Returns its id. */
export async function createDownload(user: AppUser, input: DownloadInput): Promise<string> {
  assertRole(user, "admin");
  const { data, error } = await admin()
    .from("products")
    .insert({ kind: "download", ...row(input), active: false })
    .select("id")
    .single();
  if (error || !data) throw saveProblem(error ?? {});
  return data.id;
}

export async function saveDownload(user: AppUser, id: string, input: DownloadInput): Promise<void> {
  assertRole(user, "admin");
  if (input.active && input.priceCents === null) throw new Error("Set a price before putting this on sale.");
  const { error, count } = await admin()
    .from("products")
    .update({ ...row(input), active: input.active, updated_at: new Date().toISOString() }, { count: "exact" })
    .eq("id", id)
    .eq("kind", "download");
  if (error) throw saveProblem(error);
  if (!count) throw new Error("That download no longer exists.");
}

function row(input: DownloadInput) {
  return {
    title: input.title,
    slug: input.slug,
    category_id: input.categoryId,
    summary: input.summary || null,
    description: input.description || null,
    price_cents: input.priceCents,
    sort: input.sort,
  };
}

async function download(id: string) {
  const { data, error } = await admin().from("products").select("*").eq("id", id).eq("kind", "download").maybeSingle();
  if (error) throw internal(error);
  if (!data) throw new Error("That download no longer exists.");
  return data;
}

/** Where the admin's browser uploads a new PDF for the download. Nothing changes until finishUpload. */
export async function startUpload(user: AppUser, id: string): Promise<{ signedUrl: string; path: string }> {
  assertRole(user, "admin");
  await download(id);
  const target = await uploadAddress(PRIVATE_BUCKET, paths.original(id, crypto.randomUUID()));
  return { signedUrl: target.signedUrl, path: target.path };
}

/**
 * Checks an uploaded PDF and makes it the download's file: a PDF, within the size limit, not
 * protected, readable. One that fails is deleted and the file in use stays. Previews must be
 * made again from the new file, so they're cleared. Returns the page count.
 */
export async function finishUpload(user: AppUser, id: string, path: string): Promise<number> {
  assertRole(user, "admin");
  if (!paths.isOriginalOf(id, path)) throw new Error("That upload isn't for this download.");
  const product = await download(id);
  const bytes = await fileSize(PRIVATE_BUCKET, path);
  if (bytes === null) throw new Error("The upload didn't arrive. Try again.");
  let problem: string | null;
  let pages: number | null = null;
  if (bytes > MAX_PDF_BYTES) problem = uploadProblem({ bytes, isPdf: true, encrypted: false, pages: 1 });
  else {
    const content = await readFile(PRIVATE_BUCKET, path);
    const isPdf = looksLikePdf(content);
    const info = isPdf ? await inspectPdf(content) : { pages: null, encrypted: false };
    pages = info.pages;
    problem = uploadProblem({ bytes, isPdf, ...info });
  }
  if (problem || !pages) {
    await removeFiles(PRIVATE_BUCKET, [path]).catch((error) => console.error("Removing a refused upload failed", forLog(error)));
    throw new Error(problem ?? "That PDF couldn't be read.");
  }
  const { error } = await admin()
    .from("products")
    .update({ file_path: path, file_bytes: bytes, page_count: pages, preview_count: 0, updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) throw internal(error, "Could not save the PDF.");
  // The old file goes once the new one is in use. Buyers' copies were made from it already.
  if (product.file_path && product.file_path !== path) {
    await removeFiles(PRIVATE_BUCKET, [product.file_path]).catch((removeError) => console.error("Removing a replaced PDF failed", forLog(removeError)));
  }
  return pages;
}

/** A short-lived link to the PDF in use, for the admin's browser to make the previews from again. */
export async function originalLink(user: AppUser, id: string): Promise<string> {
  assertRole(user, "admin");
  const product = await download(id);
  if (!product.file_path) throw new Error("Upload the PDF first.");
  return privateLink(product.file_path, `${product.slug ?? "download"}.pdf`, 300);
}

/** How many preview pages a download shows: the first few, at most its length. */
export function previewPagesFor(pageCount: number): number {
  return Math.min(PREVIEW_PAGES, pageCount);
}

/** Upload addresses for the previews the admin's browser rendered: a clear and a blurred image per page. */
export async function startPreviews(user: AppUser, id: string): Promise<{ clear: string[]; blurred: string[] }> {
  assertRole(user, "admin");
  const product = await download(id);
  if (!product.file_path || !product.page_count) throw new Error("Upload the PDF first.");
  const pages = Array.from({ length: previewPagesFor(product.page_count) }, (_, index) => index + 1);
  const clear = await Promise.all(pages.map((page) => uploadAddress(PRIVATE_BUCKET, paths.clearPreview(id, page))));
  const blurred = await Promise.all(pages.map((page) => uploadAddress(PUBLIC_BUCKET, paths.blurredPreview(id, page))));
  return { clear: clear.map((target) => target.signedUrl), blurred: blurred.map((target) => target.signedUrl) };
}

/** Records the previews once they're all uploaded. */
export async function finishPreviews(user: AppUser, id: string): Promise<void> {
  assertRole(user, "admin");
  const product = await download(id);
  if (!product.page_count) throw new Error("Upload the PDF first.");
  const count = previewPagesFor(product.page_count);
  for (let page = 1; page <= count; page += 1) {
    const [clear, blurred] = await Promise.all([fileSize(PRIVATE_BUCKET, paths.clearPreview(id, page)), fileSize(PUBLIC_BUCKET, paths.blurredPreview(id, page))]);
    if (!clear || !blurred) throw new Error(`The preview of page ${page} didn't arrive. Make the previews again.`);
  }
  const { error } = await admin().from("products").update({ preview_count: count, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw internal(error, "Could not save the previews.");
}

/** Where the admin's browser uploads a cover image (already turned into a JPEG). */
export async function startCover(user: AppUser, id: string): Promise<string> {
  assertRole(user, "admin");
  await download(id);
  return (await uploadAddress(PUBLIC_BUCKET, paths.cover(id))).signedUrl;
}

export async function finishCover(user: AppUser, id: string): Promise<void> {
  assertRole(user, "admin");
  await download(id);
  if (!(await fileSize(PUBLIC_BUCKET, paths.cover(id)))) throw new Error("The cover didn't arrive. Try again.");
  const { error } = await admin().from("products").update({ cover_path: paths.cover(id), updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw internal(error, "Could not save the cover.");
}

/** Takes the cover away; the first page's blurred preview is shown instead. */
export async function removeCover(user: AppUser, id: string): Promise<void> {
  assertRole(user, "admin");
  await download(id);
  const { error } = await admin().from("products").update({ cover_path: null, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw internal(error, "Could not remove the cover.");
  await removeFiles(PUBLIC_BUCKET, [paths.cover(id)]).catch((removeError) => console.error("Removing a cover failed", forLog(removeError)));
}

/** Adds a category, or renames and reorders one. */
export async function saveDownloadCategory(user: AppUser, input: { id?: string; name: string; sort: number }): Promise<void> {
  assertRole(user, "admin");
  const name = input.name.trim();
  if (!name) throw new Error("Name the category.");
  const slug = slugFor(name);
  if (!slug) throw new Error("Use some letters or numbers in the name.");
  const { error } = input.id
    ? await admin().from("product_categories").update({ name, slug, sort: input.sort }).eq("id", input.id).eq("kind", "download")
    : await admin().from("product_categories").insert({ kind: "download", name, slug, sort: input.sort });
  if (error?.code === "23505") throw new Error("There's already a category with that name.");
  if (error) throw internal(error, "Could not save the category.");
}
