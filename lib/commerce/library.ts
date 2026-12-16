/**
 * A person's Library: the downloads they own, and the link that hands them their own
 * watermarked copy. Each download is counted (download_events), the first one is recorded
 * because it ends the right to a refund, and the admins are told once when a copy passes the
 * soft limit. Nothing is ever blocked by the limit.
 */
import { loadUser, type AppUser } from "../accounts";
import { hashToken } from "../crypto";
import { admin, must } from "../db";
import { DOWNLOAD_SOFT_LIMIT, paths, PRIVATE_BUCKET, reachesSoftLimit } from "../download-rules";
import { noticeEmail } from "../emails";
import { forLog, internal } from "../errors";
import { sendMail } from "../mailer";
import { fileSize, privateImageLinks, privateLink, publicUrl, removeFiles } from "../storage";
import { orderNumber } from "./checkout";
import { makeLicensedCopy } from "./provisioning";
import { versioned } from "./resources";

export type LibraryItem = {
  /** The entitlement's id: what the download button asks for. */
  id: string;
  title: string;
  slug: string | null;
  pages: number | null;
  /** The cover, else the first page (clear: it's theirs). */
  image: string | null;
  orderNumber: string;
  grantedAt: string;
  downloads: number;
  /** False while the worker is still stamping their copy. */
  ready: boolean;
};

/** Whether this person owns any download: decides whether the portals show a Library tab. */
export async function ownsDownloads(userId: string): Promise<boolean> {
  const { count, error } = await admin().from("entitlements").select("id", { count: "exact", head: true }).eq("user_id", userId).is("revoked_at", null);
  if (error) {
    console.error("Checking for downloads failed", forLog(error));
    return false;
  }
  return (count ?? 0) > 0;
}

/**
 * Ends access to downloads, for a refund or a deleted account: the entitlements are revoked and
 * the stamped copies, which carry the buyer's name and email, deleted. Copies of entitlements
 * already revoked go too. If Storage fails the path is kept, and the daily clean-up
 * (deleteRevokedCopies) tries again. Idempotent.
 */
export async function revokeEntitlements(ids: string[], reason: "refunded" | "account_deleted" | "admin"): Promise<void> {
  if (ids.length === 0) return;
  await must(
    admin().from("entitlements").update({ revoked_at: new Date().toISOString(), revoke_reason: reason }).in("id", ids).is("revoked_at", null),
    "Could not end access to the download.",
  );
  await deleteRevokedCopies(ids).catch((error) => console.error("Deleting revoked download copies failed; the daily clean-up retries", forLog(error)));
}

/** Deletes the stamped copies of revoked entitlements (these ids, or any): returns how many. */
export async function deleteRevokedCopies(ids?: string[]): Promise<number> {
  let query = admin().from("entitlements").select("id, licensed_path").not("revoked_at", "is", null).not("licensed_path", "is", null).limit(200);
  if (ids) query = query.in("id", ids);
  const { data, error } = await query;
  if (error) throw internal(error, "Could not find the copies to delete.");
  const rows = (data ?? []).filter((row): row is { id: string; licensed_path: string } => Boolean(row.licensed_path));
  if (rows.length === 0) return 0;
  await removeFiles(PRIVATE_BUCKET, rows.map((row) => row.licensed_path));
  await must(admin().from("entitlements").update({ licensed_path: null }).in("id", rows.map((row) => row.id)), "Could not record the deleted copies.");
  return rows.length;
}

/** The downloads this person owns, newest first. */
export async function libraryFor(user: AppUser): Promise<LibraryItem[]> {
  const { data, error } = await admin()
    .from("entitlements")
    .select("id, granted_at, licensed_at, download_count, product_id, orders!inner(checkout_id), products!inner(title, slug, page_count, preview_count, cover_path, updated_at)")
    .eq("user_id", user.id)
    .is("revoked_at", null)
    .order("granted_at", { ascending: false });
  if (error) throw internal(error, "Could not load your Library.");
  const rows = data ?? [];
  const firstPages = rows.filter((row) => !row.products.cover_path && row.products.preview_count > 0).map((row) => paths.clearPreview(row.product_id, 1));
  const clear = await privateImageLinks(firstPages).catch((linkError) => {
    console.error("Signing preview links failed", forLog(linkError));
    return new Map<string, string>();
  });
  return rows.map((row) => ({
    id: row.id,
    title: row.products.title ?? "Download",
    slug: row.products.slug,
    pages: row.products.page_count,
    image: row.products.cover_path
      ? versioned(publicUrl(row.products.cover_path), row.products.updated_at)
      : (clear.get(paths.clearPreview(row.product_id, 1)) ?? null),
    orderNumber: orderNumber(row.orders.checkout_id),
    grantedAt: row.granted_at,
    downloads: row.download_count,
    ready: Boolean(row.licensed_at),
  }));
}

/**
 * A short-lived link to the person's own copy. Refuses anything that isn't theirs or has been
 * refunded; makes the copy again if it's missing. `ip` is stored only as a keyed hash.
 */
export async function downloadLink(user: AppUser, entitlementId: string, ip: string): Promise<string> {
  const { data: entitlement, error } = await admin()
    .from("entitlements")
    .select("id, user_id, product_id, licensed_path, revoked_at, limit_notified_at, orders!inner(checkout_id), products!inner(title, slug)")
    .eq("id", entitlementId)
    .maybeSingle();
  if (error) throw internal(error, "Could not find that download.");
  // Someone else's copy gets the same answer as one that doesn't exist.
  if (!entitlement || entitlement.user_id !== user.id) throw new Error("That download isn't in your Library.");
  if (entitlement.revoked_at) throw new Error("This download was refunded, so it's no longer in your Library.");

  let path = entitlement.licensed_path;
  if (!path || (await fileSize(PRIVATE_BUCKET, path)) === null) {
    const owner = await loadUser(user.id);
    if (!owner) throw new Error("That download isn't in your Library.");
    path = await makeLicensedCopy(entitlement, entitlement.orders, owner).catch((copyError) => {
      throw internal(copyError, "Your copy isn't ready yet. Please try again in a few minutes.");
    });
  }

  const link = await privateLink(path, `${entitlement.products.slug ?? "download"}.pdf`).catch((linkError) => {
    throw internal(linkError, "Could not prepare your download. Please try again.");
  });
  await recordDownload(entitlement, user, ip);
  return link;
}

/** Counts the download, notes the first one, and tells the admins once at the soft limit. */
async function recordDownload(
  entitlement: { id: string; limit_notified_at: string | null; products: { title: string | null } },
  user: AppUser,
  ip: string,
): Promise<void> {
  const now = new Date().toISOString();
  await must(admin().from("download_events").insert({ entitlement_id: entitlement.id, ip_hash: hashToken(`download-ip:${ip}`) }));
  // Counted from the events, so two downloads at once can't both write the same number.
  const { count, error } = await admin().from("download_events").select("id", { count: "exact", head: true }).eq("entitlement_id", entitlement.id);
  if (error) throw internal(error, "Could not record the download.");
  const downloads = count ?? 0;
  await must(admin().from("entitlements").update({ download_count: downloads }).eq("id", entitlement.id));
  await must(admin().from("entitlements").update({ first_downloaded_at: now }).eq("id", entitlement.id).is("first_downloaded_at", null));
  if (!reachesSoftLimit(downloads, Boolean(entitlement.limit_notified_at))) return;
  // Claimed, so only one request sends the email.
  const { data: claimed } = await admin()
    .from("entitlements")
    .update({ limit_notified_at: now })
    .eq("id", entitlement.id)
    .is("limit_notified_at", null)
    .select("id");
  if (claimed?.length) await notifySoftLimit(entitlement.products.title ?? "a download", user, downloads);
}

async function notifySoftLimit(title: string, user: AppUser, downloads: number): Promise<void> {
  try {
    const { systemNotificationRecipients } = await import("../profile");
    const base = process.env.APP_URL?.trim().replace(/\/$/, "");
    const detail = `${user.name || "A buyer"} has downloaded their copy of ${title} ${downloads} times (the soft limit is ${DOWNLOAD_SOFT_LIMIT}). Nothing has been blocked; it may be worth a look.`;
    for (const to of await systemNotificationRecipients()) {
      await sendMail({
        to,
        ...noticeEmail({
          subject: "A download has been downloaded many times",
          heading: "Download limit reached",
          message: base ? `${detail} See ${base}/admin?tab=users.` : detail,
          origin: base,
        }),
      });
    }
  } catch (error) {
    console.error("Soft limit email failed", forLog(error));
  }
}
