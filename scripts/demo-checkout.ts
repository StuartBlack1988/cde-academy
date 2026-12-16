// Dummy orders for the demo scripts. Every order belongs to a checkout (one payment) and is on
// that checkout's invoice for its party, so each dummy order gets a checkout of its own and
// one invoice, written directly with the invoice state the demo wants.
import type { SupabaseClient } from "@supabase/supabase-js";

type DemoOrder = {
  payer_user_id: string;
  organisation_id?: string | null;
  course_id: string;
  type: string;
  quantity: number;
  unit_amount_cents: number;
  amount_cents: number;
  refund_percent: number;
  access_months: number | null;
  status: string;
  pf_payment_id?: string | null;
  provision_status?: string;
  metadata?: Record<string, unknown>;
  created_at?: string;
};

type DemoInvoice = { status?: string; xeroInvoiceId?: string | null };

function fail(what: string, error: { message: string } | null): never {
  throw new Error(`${what}: ${error?.message ?? "no row"}`);
}

/** Inserts the order with its checkout and invoice, and returns the order's id. */
export async function insertDemoOrder(db: SupabaseClient, order: DemoOrder, invoice: DemoInvoice = {}): Promise<string> {
  const orgId = order.organisation_id ?? null;
  const { data: checkout, error: checkoutError } = await db
    .from("checkouts")
    .insert({
      payer_user_id: order.payer_user_id,
      status: order.status,
      amount_cents: order.amount_cents,
      pf_payment_id: order.pf_payment_id ?? null,
      ...(order.created_at ? { created_at: order.created_at } : {}),
    })
    .select("id")
    .single();
  if (checkoutError || !checkout) fail("insert dummy checkout", checkoutError);
  const { data: row, error } = await db
    .from("orders")
    .insert({ ...order, checkout_id: checkout.id, bill_to_organisation_id: orgId })
    .select("id")
    .single();
  if (error || !row) fail("insert dummy order", error);
  const { error: invoiceError } = await db.from("checkout_invoices").insert({
    checkout_id: checkout.id,
    bill_to_organisation_id: orgId,
    amount_cents: order.amount_cents,
    invoice_status: invoice.status ?? "complete",
    xero_invoice_id: invoice.xeroInvoiceId ?? null,
    ...(order.created_at ? { created_at: order.created_at } : {}),
  });
  if (invoiceError) fail("insert dummy invoice", invoiceError);
  return row.id as string;
}

/** Deletes dummy orders through their checkouts, which takes their invoices with them. */
export async function deleteDemoOrders(db: SupabaseClient, orderIds: string[]): Promise<void> {
  if (orderIds.length === 0) return;
  const { data, error } = await db.from("orders").select("checkout_id").in("id", orderIds);
  if (error) fail("find dummy checkouts", error);
  const checkoutIds = [...new Set((data ?? []).map((row) => row.checkout_id as string))];
  const { error: deleteError } = await db.from("checkouts").delete().in("id", checkoutIds);
  if (deleteError) fail("delete dummy orders", deleteError);
}
