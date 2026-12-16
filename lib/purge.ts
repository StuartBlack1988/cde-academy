// The daily clean-up that applies the retention schedule in lib/retention.ts (POPIA s 14). Every
// step is safe to repeat, and one failing step doesn't stop the others.

import { decryptString, emailHash, encryptString } from "./crypto";
import { deleteRevokedCopies } from "./commerce/library";
import { admin, logIfFailed } from "./db";
import { forLog } from "./errors";
import { retentionCutoffs, SIGN_IN_AUDIT_ACTIONS } from "./retention";

/** How many rows one run handles per step, so a backlog can't hold the cron past its time limit. */
const BATCH = 500;

export type PurgeCounts = Record<string, number>;

export async function purgeExpiredData(now = new Date()): Promise<PurgeCounts> {
  const cut = retentionCutoffs(now);
  const counts: PurgeCounts = {};
  const step = async (name: string, run: () => Promise<number>) => {
    try {
      counts[name] = await run();
    } catch (error) {
      console.error(`Retention step ${name} failed`, forLog(error));
      counts[name] = -1;
    }
  };

  await step("closedInvites", () => anonymiseClosedInvites(cut.closedInviteDays));
  await step("unconfirmedAccounts", () => removeUnconfirmedAccounts(cut.unconfirmedAccountDays));
  await step("unpaidOrders", () => deleteUnpaidOrders(cut.unpaidOrderDays));
  await step("cartItems", () => purgeStaleCartItems(now));
  await step("pendingEmailChanges", () => clearExpiredEmailChanges(now.toISOString()));
  await step("resolvedDrift", async () => count(await admin().from("lms_drift").delete().not("resolved_at", "is", null).lt("resolved_at", cut.resolvedDriftDays).select("id")));
  await step("syncItems", async () => count(await admin().from("crud_run_items").delete().lt("created_at", cut.syncItemDays).select("id")));
  await step("syncRuns", async () => count(await admin().from("crud_runs").delete().lt("started_at", cut.syncRunDays).select("id")));
  await step("downloadIps", async () =>
    count(await admin().from("download_events").update({ ip_hash: null }).not("ip_hash", "is", null).lt("at", cut.downloadIpDays).select("id")),
  );
  // Copies a refund or account deletion couldn't delete at the time.
  await step("revokedCopies", () => deleteRevokedCopies());
  await step("signInAudit", async () =>
    count(await admin().from("audit_log").delete().in("action", [...SIGN_IN_AUDIT_ACTIONS]).lt("created_at", cut.signInAuditDays).select("id")),
  );
  await step("audit", async () => count(await admin().from("audit_log").delete().lt("created_at", cut.auditDays).select("id")));

  const removed = Object.entries(counts).filter(([, value]) => value !== 0);
  if (removed.length) console.info("Retention clean-up", Object.fromEntries(removed));
  return counts;
}

function count(result: { data: unknown[] | null; error: { message: string } | null }): number {
  if (result.error) throw new Error(result.error.message);
  return result.data?.length ?? 0;
}

/** Lapsed and cancelled invites keep the seat's history but lose the invitee's name and email. */
async function anonymiseClosedInvites(before: string): Promise<number> {
  const { data, error } = await admin()
    .from("seat_assignments")
    .select("id, name_ciphertext")
    .in("status", ["lapsed", "cancelled"])
    .lt("invited_at", before)
    .is("user_id", null)
    .limit(BATCH * 4);
  if (error) throw new Error(error.message);
  // Already-anonymised rows can't be told apart in SQL (the name is encrypted), so they are skipped here.
  const removedName = "Removed";
  let done = 0;
  for (const row of data ?? []) {
    if (done >= BATCH) break;
    if (row.name_ciphertext && isRemoved(row.name_ciphertext as string, removedName)) continue;
    const placeholder = `removed-${row.id}@removed.invalid`;
    await logIfFailed(
      admin()
        .from("seat_assignments")
        .update({ name_ciphertext: encryptString(removedName), email_ciphertext: encryptString(placeholder), email_hash: emailHash(placeholder), token_hash: null })
        .eq("id", row.id),
      `Anonymising closed invite ${row.id}`,
    );
    done += 1;
  }
  return done;
}

function isRemoved(ciphertext: string, removedName: string): boolean {
  try {
    return decryptString(ciphertext) === removedName;
  } catch {
    return false;
  }
}

/**
 * Accounts nobody ever set a password for, older than the cutoff, with nothing that points at
 * them (orders, enrolments, seats, refunds). An organisation made for one is removed with it when
 * it has no other admin, no orders and no seats.
 */
async function removeUnconfirmedAccounts(before: string): Promise<number> {
  const { data: people, error } = await admin()
    .from("profiles")
    .select("id")
    .eq("email_confirmed", false)
    .is("deleted_at", null)
    .lt("created_at", before)
    .limit(BATCH);
  if (error) throw new Error(error.message);
  let removed = 0;
  for (const { id } of people ?? []) {
    const [orders, enrolments, seats, refunds, extensions] = await Promise.all([
      admin().from("orders").select("id", { count: "exact", head: true }).eq("payer_user_id", id),
      admin().from("enrolments").select("id", { count: "exact", head: true }).eq("user_id", id),
      admin().from("seat_assignments").select("id", { count: "exact", head: true }).eq("user_id", id),
      admin().from("refund_requests").select("id", { count: "exact", head: true }).eq("payer_user_id", id),
      admin().from("enrolment_extensions").select("id", { count: "exact", head: true }).eq("actor_id", id),
    ]);
    if ([orders, enrolments, seats, refunds, extensions].some((result) => result.error || (result.count ?? 0) > 0)) continue;

    const { data: membership } = await admin().from("organisation_members").select("organisation_id").eq("user_id", id).maybeSingle();
    const orgId = (membership?.organisation_id as string | undefined) ?? null;
    let removeOrg = false;
    if (orgId) {
      const [members, orgOrders, pools] = await Promise.all([
        admin().from("organisation_members").select("user_id", { count: "exact", head: true }).eq("organisation_id", orgId),
        admin().from("orders").select("id", { count: "exact", head: true }).eq("organisation_id", orgId),
        admin().from("seat_pools").select("id", { count: "exact", head: true }).eq("organisation_id", orgId),
      ]);
      removeOrg = (members.count ?? 0) <= 1 && (orgOrders.count ?? 0) === 0 && (pools.count ?? 0) === 0;
    }
    // Deleting the sign-in account removes the profile, roles and membership (on delete cascade).
    const deleted = await admin().auth.admin.deleteUser(id);
    if (deleted.error) {
      console.error(`Removing unconfirmed account ${id} failed`, forLog(deleted.error));
      continue;
    }
    if (orgId && removeOrg) await logIfFailed(admin().from("organisations").delete().eq("id", orgId), `Removing unused organisation ${orgId}`);
    await logIfFailed(admin().from("audit_log").insert({ actor_id: null, action: "unconfirmed_account_removed", detail: { userId: id } }), "Audit log");
    removed += 1;
  }
  return removed;
}

/**
 * Checkouts never paid, with their orders and invoices. One at a time, so a checkout whose
 * order something still points at is just skipped.
 */
async function deleteUnpaidOrders(before: string): Promise<number> {
  const { data, error } = await admin().from("checkouts").select("id").in("status", ["pending", "failed"]).lt("created_at", before).limit(BATCH);
  if (error) throw new Error(error.message);
  let removed = 0;
  for (const { id } of data ?? []) {
    const { error: deleteError } = await admin().from("checkouts").delete().eq("id", id).in("status", ["pending", "failed"]);
    if (!deleteError) removed += 1;
  }
  return removed;
}

/** An email change nobody confirmed in time leaves the new address behind; clear it. */
async function clearExpiredEmailChanges(now: string): Promise<number> {
  return count(
    await admin()
      .from("profiles")
      .update({ pending_email_ciphertext: null, pending_email_hash: null, pending_email_token_hash: null, pending_email_expires_at: null })
      .lt("pending_email_expires_at", now)
      .select("id"),
  );
}

/** Cart items nobody has changed for the retention period (lib/retention.ts). Returns how many went. */
export async function purgeStaleCartItems(now = new Date()): Promise<number> {
  const { data, error } = await admin().from("cart_items").delete().lt("updated_at", retentionCutoffs(now).cartItemDays).select("id");
  if (error) throw error;
  return data.length;
}
