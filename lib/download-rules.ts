/**
 * Downloads' rules, with no database or storage: where each file lives, what the watermark
 * says, when a copy can be refunded and when the admins hear about heavy downloading.
 * lib/storage.ts moves the files and lib/watermark.ts stamps them; these decide the rest.
 */

/** The largest PDF an admin can upload: Supabase Storage's default limit for one file. */
export const MAX_PDF_BYTES = 50 * 1024 * 1024;
/** How many pages are shown as previews, blurred to the public and clear to owners. */
export const PREVIEW_PAGES = 3;
/** Downloads of one copy after which the admins are emailed once. Never a block. */
export const DOWNLOAD_SOFT_LIMIT = 10;
/** How long a download link works. */
export const DOWNLOAD_LINK_SECONDS = 60;

export const PRIVATE_BUCKET = "downloads";
export const PUBLIC_BUCKET = "download-previews";

/**
 * Where a download's files live: the private bucket holds the original, clear previews and
 * buyers' copies; the public one blurred previews and covers. Each upload of an original gets
 * its own name (`version`), so one that fails its checks never replaces the file in use.
 */
export const paths = {
  original: (productId: string, version: string) => `originals/${productId}/${version}.pdf`,
  /** Whether `path` is one of this download's originals (an upload the admin asks to use). */
  isOriginalOf: (productId: string, path: string) => new RegExp(`^originals/${productId}/[0-9a-f-]{36}\\.pdf$`).test(path),
  clearPreview: (productId: string, page: number) => `previews/${productId}/${page}.jpg`,
  licensed: (userId: string, entitlementId: string) => `licensed/${userId}/${entitlementId}.pdf`,
  blurredPreview: (productId: string, page: number) => `${productId}/${page}.jpg`,
  cover: (productId: string) => `${productId}/cover.jpg`,
};

/** Whether the bytes start like a PDF ("%PDF-"), checked before anything else reads them. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const head = [0x25, 0x50, 0x44, 0x46, 0x2d];
  return bytes.length > head.length && head.every((byte, index) => bytes[index] === byte);
}

/** Why an uploaded PDF can't be used, or null. `pages` is null when it couldn't be read. */
export function uploadProblem(file: { bytes: number; isPdf: boolean; encrypted: boolean; pages: number | null }): string | null {
  if (!file.isPdf) return "That file isn't a PDF.";
  if (file.bytes > MAX_PDF_BYTES) return `A PDF can be up to ${MAX_PDF_BYTES / 1024 / 1024} MB.`;
  if (file.encrypted) return "That PDF is protected (a password, or limits on printing or copying), so it can't be watermarked. Save a copy without protection and upload that.";
  if (!file.pages) return "That PDF couldn't be read. Save it again from the program that made it and upload that.";
  return null;
}

/** A web address for a title: "Carb Counting (2nd ed.)" → "carb-counting-2nd-ed". */
export function slugFor(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

/** The footer stamped on every page of a buyer's copy, and kept in its metadata. */
export function watermarkText(buyer: { name: string; email: string; orderNumber: string; date: string }): string {
  return `Licensed to ${buyer.name} · ${buyer.email} · Order ${buyer.orderNumber} · ${buyer.date} · For your own use and your own patients. Not for distribution.`;
}

/** A download can be refunded until its buyer first downloads it (unless faulty, which an admin decides). */
export function refundableDownload(entitlement: { first_downloaded_at: string | null; revoked_at: string | null }): boolean {
  return !entitlement.revoked_at && !entitlement.first_downloaded_at;
}

/** Whether this download takes a copy to the soft limit and the admins haven't been told yet. */
export function reachesSoftLimit(downloadCount: number, alreadyNotified: boolean): boolean {
  return !alreadyNotified && downloadCount >= DOWNLOAD_SOFT_LIMIT;
}
