/**
 * Files in Supabase Storage, for downloads: the private bucket (originals, clear previews,
 * buyers' watermarked copies) and the public one (blurred previews, covers). Everything goes
 * through the service-role client, like every other data access; the private bucket has no
 * storage policies, so nothing else can reach it. Paths come from `paths` in download-rules.
 */
import { admin } from "./db";
import { DOWNLOAD_LINK_SECONDS, PRIVATE_BUCKET, PUBLIC_BUCKET } from "./download-rules";
import { internal } from "./errors";

export type Bucket = typeof PRIVATE_BUCKET | typeof PUBLIC_BUCKET;

/**
 * A one-off address the admin's browser uploads a file to directly, so the file never passes
 * through Vercel (whose requests are limited to 4.5 MB). Replaces what's at `path`.
 */
export async function uploadAddress(bucket: Bucket, path: string): Promise<{ signedUrl: string; token: string; path: string }> {
  const { data, error } = await admin().storage.from(bucket).createSignedUploadUrl(path, { upsert: true });
  if (error || !data) throw internal(error, "Could not start the upload.");
  return data;
}

/** A file's bytes. */
export async function readFile(bucket: Bucket, path: string): Promise<Uint8Array> {
  const { data, error } = await admin().storage.from(bucket).download(path);
  if (error || !data) throw internal(error, "Could not read the file.");
  return new Uint8Array(await data.arrayBuffer());
}

/** Writes (or replaces) a file. */
export async function writeFile(bucket: Bucket, path: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const { error } = await admin().storage.from(bucket).upload(path, bytes, { contentType, upsert: true });
  if (error) throw internal(error, "Could not save the file.");
}

/** Deletes files; ones already gone are fine. */
export async function removeFiles(bucket: Bucket, filePaths: string[]): Promise<void> {
  if (filePaths.length === 0) return;
  const { error } = await admin().storage.from(bucket).remove(filePaths);
  if (error) throw internal(error, "Could not delete the file.");
}

/** Whether a file is there, and its size in bytes. */
export async function fileSize(bucket: Bucket, path: string): Promise<number | null> {
  const slash = path.lastIndexOf("/");
  const folder = slash === -1 ? "" : path.slice(0, slash);
  const name = path.slice(slash + 1);
  const { data, error } = await admin().storage.from(bucket).list(folder, { search: name, limit: 10 });
  if (error) throw internal(error, "Could not read the file.");
  const file = (data ?? []).find((entry) => entry.name === name);
  return file ? Number((file.metadata as { size?: number } | null)?.size ?? 0) : null;
}

/**
 * A short-lived link to a private file, which the browser saves as `filename`. Only ever made
 * for a buyer's own copy (or an admin), after the caller has checked who's asking.
 */
export async function privateLink(path: string, filename: string, seconds = DOWNLOAD_LINK_SECONDS): Promise<string> {
  const { data, error } = await admin().storage.from(PRIVATE_BUCKET).createSignedUrl(path, seconds, { download: filename });
  if (error || !data) throw internal(error, "Could not make the download link.");
  return data.signedUrl;
}

/** Signed links to private images (clear previews), shown to owners and admins only. */
export async function privateImageLinks(filePaths: string[], seconds = 600): Promise<Map<string, string>> {
  if (filePaths.length === 0) return new Map();
  const { data, error } = await admin().storage.from(PRIVATE_BUCKET).createSignedUrls(filePaths, seconds);
  if (error) throw internal(error, "Could not load the previews.");
  const links = new Map<string, string>();
  for (const row of data ?? []) if (row.path && row.signedUrl) links.set(row.path, row.signedUrl);
  return links;
}

/** The public address of a blurred preview or cover. */
export function publicUrl(path: string): string {
  return admin().storage.from(PUBLIC_BUCKET).getPublicUrl(path).data.publicUrl;
}
