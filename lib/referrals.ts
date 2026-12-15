import type { AppUser } from "./accounts";
import { admin, logIfFailed } from "./db";
import { internal } from "./errors";
import { decryptString, encryptString, isVersionedCiphertext } from "./crypto";

/** The free-text referral answer. Answers saved before it was encrypted are plain text until re-encrypted. */
export function openReferralDetail(stored: string | null): string {
  if (!stored) return "";
  if (!isVersionedCiphertext(stored)) return stored;
  try {
    return decryptString(stored);
  } catch {
    return "";
  }
}

/** One answer to "How did you hear about us?". */
export type ReferralSource = { id: string; label: string; asksDetail: boolean; active: boolean; sortOrder: number };

const toSource = (row: Record<string, unknown>): ReferralSource => ({
  id: row.id as string,
  label: row.label as string,
  asksDetail: Boolean(row.asks_detail),
  active: Boolean(row.active),
  sortOrder: (row.sort_order as number) ?? 0,
});

/** The answers offered now, in order. With `includeRemoved`, removed ones too (for reports). */
export async function referralSources(options: { includeRemoved?: boolean } = {}): Promise<ReferralSource[]> {
  let query = admin().from("referral_sources").select("*").order("sort_order").order("created_at");
  if (!options.includeRemoved) query = query.eq("active", true);
  const { data, error } = await query;
  if (error) throw internal(error);
  return (data ?? []).map(toSource);
}

function assertAdmin(user: AppUser) {
  if (!user.roles.includes("admin")) throw new Error("Admins only");
}

/** Adds an answer, placed just before Other-style answers that ask for detail. */
export async function addReferralSource(user: AppUser, input: { label: string; asksDetail: boolean }): Promise<void> {
  assertAdmin(user);
  const label = input.label.trim().replace(/\s+/g, " ");
  if (!label) throw new Error("Enter the answer's wording.");
  if (label.length > 60) throw new Error("Keep the answer to 60 characters or fewer.");
  const current = await referralSources();
  if (current.some((source) => source.label.toLowerCase() === label.toLowerCase())) throw new Error("That answer is already offered.");
  const plain = current.filter((source) => !source.asksDetail);
  const sortOrder = (plain.length ? Math.max(...plain.map((source) => source.sortOrder)) : 0) + 10;
  const { error } = await admin().from("referral_sources").insert({ label, asks_detail: input.asksDetail, sort_order: sortOrder });
  if (error) throw internal(error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "referral_source_added", detail: { label } }), "Audit log");
}

/** Stops offering an answer. People who already chose it keep their answer in the reports. */
export async function removeReferralSource(user: AppUser, id: string): Promise<void> {
  assertAdmin(user);
  const current = await referralSources();
  if (!current.some((source) => source.id === id)) throw new Error("That answer was not found.");
  if (current.length < 2) throw new Error("Keep at least one answer.");
  const { error } = await admin().from("referral_sources").update({ active: false }).eq("id", id);
  if (error) throw internal(error);
  await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "referral_source_removed", detail: { id } }), "Audit log");
}

/**
 * Records someone's answer, or that they skipped the question (sourceId null). Either way
 * they aren't asked again.
 */
export async function recordReferral(userId: string, input: { sourceId: string | null; detail?: string }): Promise<void> {
  let label: string | null = null;
  let detail: string | null = null;
  if (input.sourceId) {
    const { data } = await admin().from("referral_sources").select("*").eq("id", input.sourceId).eq("active", true).maybeSingle();
    if (!data) throw new Error("Choose one of the answers.");
    const source = toSource(data);
    label = source.label;
    detail = source.asksDetail ? (input.detail ?? "").trim().slice(0, 200) || null : null;
  }
  const { error } = await admin()
    .from("profiles")
    .update({ referral_source_id: input.sourceId, referral_label: label, referral_detail_ciphertext: detail ? encryptString(detail) : null, referral_answered_at: new Date().toISOString() })
    .eq("id", userId);
  if (error) throw internal(error);
}

// ---- The admin Sources report ----

export type SourceRow = {
  key: string;
  label: string;
  removed: boolean;
  signups: number;
  /** People who paid for at least one order. */
  customers: number;
  /** Their paid orders, less refunds processed. */
  revenueCents: number;
  /** People who completed at least one course. */
  completers: number;
};

export type SourcesReport = {
  from: string;
  to: string;
  totalSignups: number;
  answered: number;
  rows: SourceRow[];
  /** Signups per month per source key, oldest month first. */
  months: { month: string; counts: Record<string, number> }[];
  /** Free-text answers given with options that ask for detail, newest first. */
  details: { label: string; detail: string; at: string }[];
};

const SKIPPED = "skipped";
const UNANSWERED = "unanswered";

/** How people who signed up between `from` and `to` (inclusive, YYYY-MM-DD) heard about us, and what they went on to do. */
export async function sourcesReport(from: string, to: string): Promise<SourcesReport> {
  const end = new Date(`${to}T23:59:59.999Z`).toISOString();
  const start = new Date(`${from}T00:00:00.000Z`).toISOString();
  const [sources, { data: people, error }] = await Promise.all([
    referralSources({ includeRemoved: true }),
    admin()
      .from("profiles")
      .select("id, created_at, referral_source_id, referral_label, referral_detail_ciphertext, referral_answered_at")
      .gte("created_at", start)
      .lte("created_at", end)
      .is("deleted_at", null)
      .not("username", "like", "test-%"),
  ]);
  if (error) throw internal(error);
  const cohort = (people ?? []) as {
    id: string;
    created_at: string;
    referral_source_id: string | null;
    referral_label: string | null;
    referral_detail_ciphertext: string | null;
    referral_answered_at: string | null;
  }[];
  const ids = cohort.map((person) => person.id);

  const chunks = <T,>(list: T[], size = 200) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
  const orders: { id: string; payer_user_id: string; amount_cents: number }[] = [];
  const refunds: { payer_user_id: string; amount_cents: number }[] = [];
  const completed: { user_id: string }[] = [];
  for (const part of chunks(ids)) {
    const [o, r, c] = await Promise.all([
      admin().from("orders").select("id, payer_user_id, amount_cents").eq("status", "paid").in("payer_user_id", part),
      admin().from("refund_requests").select("payer_user_id, amount_cents").eq("status", "processed").in("payer_user_id", part),
      admin().from("enrolments").select("user_id").not("completed_at", "is", null).in("user_id", part),
    ]);
    orders.push(...((o.data ?? []) as typeof orders));
    refunds.push(...((r.data ?? []) as typeof refunds));
    completed.push(...((c.data ?? []) as typeof completed));
  }
  // Refunds an admin recorded against these orders (paid from the bank or the Payfast dashboard).
  const payerOfOrder = new Map(orders.map((order) => [order.id, order.payer_user_id]));
  for (const part of chunks(orders.map((order) => order.id))) {
    const { data } = await admin().from("order_refunds").select("order_id, amount_cents").in("order_id", part);
    for (const row of data ?? []) refunds.push({ payer_user_id: payerOfOrder.get(row.order_id as string) as string, amount_cents: row.amount_cents as number });
  }
  const paidBy = new Map<string, number>();
  for (const order of orders) paidBy.set(order.payer_user_id, (paidBy.get(order.payer_user_id) ?? 0) + order.amount_cents);
  const refundedBy = new Map<string, number>();
  for (const refund of refunds) refundedBy.set(refund.payer_user_id, (refundedBy.get(refund.payer_user_id) ?? 0) + refund.amount_cents);
  const completers = new Set(completed.map((row) => row.user_id));

  const keyOf = (person: (typeof cohort)[number]) =>
    person.referral_source_id ?? (person.referral_answered_at ? SKIPPED : UNANSWERED);
  const rows = new Map<string, SourceRow>();
  const blank = (key: string, label: string, removed: boolean): SourceRow => ({ key, label, removed, signups: 0, customers: 0, revenueCents: 0, completers: 0 });
  for (const source of sources) if (source.active) rows.set(source.id, blank(source.id, source.label, false));
  const monthly = new Map<string, Record<string, number>>();
  for (const person of cohort) {
    const key = keyOf(person);
    if (!rows.has(key)) {
      const source = sources.find((item) => item.id === key);
      const label = key === SKIPPED ? "Skipped the question" : key === UNANSWERED ? "Not asked yet" : (source?.label ?? person.referral_label ?? "Removed answer");
      rows.set(key, blank(key, label, Boolean(source && !source.active)));
    }
    const row = rows.get(key) as SourceRow;
    row.signups += 1;
    const paid = paidBy.get(person.id) ?? 0;
    if (paid > 0) {
      row.customers += 1;
      row.revenueCents += paid - (refundedBy.get(person.id) ?? 0);
    }
    if (completers.has(person.id)) row.completers += 1;
    const month = person.created_at.slice(0, 7);
    const counts = monthly.get(month) ?? {};
    counts[key] = (counts[key] ?? 0) + 1;
    monthly.set(month, counts);
  }

  const order = (row: SourceRow) => (row.key === SKIPPED ? 2 : row.key === UNANSWERED ? 3 : row.removed ? 1 : 0);
  const sortIndex = new Map(sources.map((source, index) => [source.id, index]));
  return {
    from,
    to,
    totalSignups: cohort.length,
    answered: cohort.filter((person) => person.referral_source_id).length,
    rows: [...rows.values()].sort((a, b) => order(a) - order(b) || (sortIndex.get(a.key) ?? 0) - (sortIndex.get(b.key) ?? 0)),
    months: [...monthly.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, counts]) => ({ month, counts })),
    details: cohort
      .filter((person) => person.referral_detail_ciphertext)
      .sort((a, b) => (b.referral_answered_at ?? "").localeCompare(a.referral_answered_at ?? ""))
      .map((person) => ({ label: person.referral_label ?? "", detail: openReferralDetail(person.referral_detail_ciphertext), at: person.referral_answered_at ?? person.created_at })),
  };
}
