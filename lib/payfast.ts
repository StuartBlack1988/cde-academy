import { createHash } from "crypto";

/** An outside service that hasn't answered by then is treated as down, so a hung call can't hold the worker. */
const OUTBOUND_TIMEOUT_MS = 20_000;

export type PayfastFields = Record<string, string>;

/**
 * PHP urlencode, which Payfast signs with: spaces as +, and ! ' ( ) * ~ escaped too, which
 * encodeURIComponent leaves alone (a course called "Wound care (CPD)" would not match).
 */
export function payfastEncode(value: string): string {
  return phpUrlencode(value.trim());
}

function phpUrlencode(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()*~]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    .replace(/%20/g, "+");
}

export function payfastSignature(fields: PayfastFields, passphrase: string): string {
  const pairs = Object.entries(fields)
    .filter(([key, value]) => key !== "signature" && value !== undefined && value !== "")
    .map(([key, value]) => `${key}=${payfastEncode(value)}`);
  let payload = pairs.join("&");
  if (passphrase) {
    payload += `&passphrase=${payfastEncode(passphrase)}`;
  }
  return createHash("md5").update(payload).digest("hex");
}

/**
 * The signature on Payfast's ITN: every field in the order received, empty ones included
 * (Payfast sends custom_str2= and the like), then the passphrase. The payment form's
 * signature skips empty fields, so the two must not share a signer.
 */
export function payfastItnSignature(fields: PayfastFields, passphrase: string): string {
  let payload = Object.entries(fields)
    .filter(([key]) => key !== "signature")
    .map(([key, value]) => `${key}=${payfastEncode(value ?? "")}`)
    .join("&");
  if (passphrase) payload += `&passphrase=${payfastEncode(passphrase)}`;
  return createHash("md5").update(payload).digest("hex");
}

/**
 * The signature for Payfast's REST API (ping, refunds), which differs from the payment form's:
 * the passphrase joins the other fields and they are all sorted by name (PHP ksort, then
 * http_build_query), instead of keeping their order with the passphrase last.
 */
export function payfastApiSignature(fields: PayfastFields, passphrase: string): string {
  const all: PayfastFields = { ...fields };
  if (passphrase) all.passphrase = passphrase;
  const payload = Object.keys(all)
    .filter((key) => key !== "signature")
    .sort()
    .map((key) => `${key}=${phpUrlencode(all[key])}`)
    .join("&");
  return createHash("md5").update(payload).digest("hex");
}

/** Payfast's API serves sandbox merchants only when asked with ?testing=true. */
function payfastApiEndpoint(path: string): string {
  return `${payfastApiUrl()}${path}${payfastSandbox() ? "?testing=true" : ""}`;
}

export function payfastProcessUrl(): string {
  return process.env.PAYFAST_PROCESS_URL ?? "https://sandbox.payfast.co.za/eng/process";
}

/**
 * Where ITNs are checked. Without PAYFAST_VALIDATE_URL it follows the process URL, so a live
 * site never asks the sandbox to confirm a live payment (or the reverse).
 */
export function payfastValidateUrl(): string {
  if (process.env.PAYFAST_VALIDATE_URL) return process.env.PAYFAST_VALIDATE_URL;
  return payfastSandbox()
    ? "https://sandbox.payfast.co.za/eng/query/validate"
    : "https://www.payfast.co.za/eng/query/validate";
}

export function payfastApiUrl(): string {
  return process.env.PAYFAST_API_URL ?? "https://api.payfast.co.za";
}

export function zar(cents: number): string {
  return (cents / 100).toFixed(2);
}

export async function validateItnWithPayfast(body: string): Promise<boolean> {
  const response = await fetch(payfastValidateUrl(), {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const text = (await response.text()).trim();
  return text === "VALID";
}

export function payfastSandbox(): boolean {
  return payfastProcessUrl().includes("sandbox");
}

/** For the admin Connections tab: Payfast's signed API ping, which checks the merchant ID and passphrase. */
export async function payfastPing(): Promise<string> {
  const response = await fetch(payfastApiEndpoint("/ping"), {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    headers: signedApiHeaders(),
    cache: "no-store",
  });
  const text = (await response.text()).trim();
  if (!response.ok) throw new Error(`Payfast answered ${response.status}${text ? `: ${text.slice(0, 120)}` : ""}`);
  return text.replace(/^"|"$/g, "");
}

function signedApiHeaders(body: PayfastFields = {}): Record<string, string> {
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const headers: PayfastFields = { "merchant-id": requiredEnv("PAYFAST_MERCHANT_ID"), version: "v1", timestamp };
  // Every body field is signed along with the headers.
  return { ...headers, signature: payfastApiSignature({ ...headers, ...body }, process.env.PAYFAST_PASSPHRASE ?? "") };
}

export type RefundMethod = "PAYMENT_SOURCE" | "BANK_PAYOUT" | "NOT_AVAILABLE";

/** What Payfast's refund query says can be refunded on a payment, and how. */
export type PayfastRefundQuery = {
  status: "REFUNDABLE" | "COMPLETED" | "NOT_AVAILABLE" | string;
  availableCents: number;
  fullMethod: RefundMethod;
  partialMethod: RefundMethod;
  /** For a bank payout: the bank names Payfast accepts, with their labels. */
  banks: { value: string; label: string }[];
  errors: string[];
};

/** Reads Payfast's GET /refunds/query reply. Anything missing reads as not refundable. */
export function readRefundQuery(json: unknown): PayfastRefundQuery {
  const reply = (json ?? {}) as Record<string, unknown>;
  const method = (part: unknown): RefundMethod => {
    const value = (part as { method?: unknown } | null)?.method;
    return value === "PAYMENT_SOURCE" || value === "BANK_PAYOUT" ? value : "NOT_AVAILABLE";
  };
  const available = Number(reply.amount_available_for_refund);
  return {
    status: typeof reply.status === "string" ? reply.status : "NOT_AVAILABLE",
    availableCents: Number.isFinite(available) ? Math.round(available) : 0,
    fullMethod: method(reply.refund_full),
    partialMethod: method(reply.refund_partial),
    banks: (Array.isArray(reply.bank_names) ? reply.bank_names : [])
      .map((bank) => bank as { bank_name?: unknown; label?: unknown })
      .filter((bank) => typeof bank.bank_name === "string" && bank.bank_name)
      .map((bank) => ({ value: bank.bank_name as string, label: typeof bank.label === "string" && bank.label ? bank.label : (bank.bank_name as string) })),
    errors: (Array.isArray(reply.errors) ? reply.errors : []).filter((error): error is string => typeof error === "string"),
  };
}

/**
 * How a refund of this amount can be paid, or why it can't. Refunding everything that is left
 * is a full refund; anything less is partial, and Payfast may allow each a different way.
 */
export function refundPlan(query: PayfastRefundQuery, amountCents: number): { method: "PAYMENT_SOURCE" | "BANK_PAYOUT" } | { refused: string } {
  if (query.status !== "REFUNDABLE") {
    return { refused: query.errors[0] ?? (query.status === "COMPLETED" ? "Payfast says this payment has already been refunded in full." : "Payfast says this payment can't be refunded.") };
  }
  if (amountCents > query.availableCents) {
    return { refused: `Payfast has only R${zar(query.availableCents)} left to refund on this payment.` };
  }
  const method = amountCents >= query.availableCents ? query.fullMethod : query.partialMethod;
  if (method === "NOT_AVAILABLE") return { refused: query.errors[0] ?? "Payfast doesn't allow this refund on this payment." };
  return { method };
}

/** Asks Payfast what can be refunded on a payment. Payfast recommends this before every refund. */
export async function queryPayfastRefund(pfPaymentId: string): Promise<PayfastRefundQuery> {
  let response: Response;
  try {
    response = await fetch(payfastApiEndpoint(`/refunds/query/${encodeURIComponent(pfPaymentId)}`), {
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      headers: signedApiHeaders(),
      cache: "no-store",
    });
  } catch (error) {
    throw new Error(`Could not ask Payfast about payment ${pfPaymentId}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const text = await response.text().catch(() => "");
  if (!response.ok) throw new Error(`Payfast couldn't look up payment ${pfPaymentId} (${response.status}): ${text.slice(0, 200)}`);
  try {
    return readRefundQuery(JSON.parse(text));
  } catch {
    throw new Error(`Payfast's answer about payment ${pfPaymentId} couldn't be read`);
  }
}

/** The buyer's bank account, for a refund Payfast pays out to a bank (a payment not made by card). */
export type RefundBankAccount = {
  holder: string;
  bank: string;
  branchCode: string;
  accountNumber: string;
  accountType: "current" | "savings";
};

/**
 * What Payfast's reply to POST /refunds means. Only a reply that says success is a paid refund.
 * A 4xx, or a readable reply that isn't success, means Payfast turned it down and no money moved;
 * anything else (a 5xx, 408, or a 2xx that can't be read) leaves it unknown.
 */
export function refundReplyOutcome(status: number, text: string): "paid" | "rejected" | "unknown" {
  if (status < 200 || status >= 300) return refundDefinitelyRejected(status) ? "rejected" : "unknown";
  try {
    const json = JSON.parse(text) as { status?: unknown; data?: { response?: unknown } };
    return json.status === "success" && json.data?.response === true ? "paid" : "rejected";
  } catch {
    return "unknown";
  }
}

export async function refundPayfastPayment(pfPaymentId: string, amountCents: number, bankAccount?: RefundBankAccount): Promise<void> {
  // Payfast requires a reason and notify_buyer; the reason is fixed so no one's details go to Payfast.
  // The buyer hears from us (the credit note), not from Payfast.
  const body: PayfastFields = { amount: String(amountCents), notify_buyer: "0", reason: "Refund from CDE Academy" };
  if (bankAccount) {
    body.bank_account_holder = bankAccount.holder;
    body.bank_name = bankAccount.bank;
    body.bank_branch_code = bankAccount.branchCode;
    body.bank_account_number = bankAccount.accountNumber;
    body.bank_account_type = bankAccount.accountType;
  }
  let response: Response;
  try {
    response = await fetch(payfastApiEndpoint(`/refunds/${encodeURIComponent(pfPaymentId)}`), {
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      method: "POST",
      headers: { ...signedApiHeaders(body), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body).toString(),
    });
  } catch (error) {
    // A timeout or dropped connection: the request may have reached Payfast and been paid.
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`No answer from Payfast (${reason}); the refund may or may not have gone through`);
  }
  const text = await response.text().catch(() => "");
  const outcome = refundReplyOutcome(response.status, text);
  if (outcome === "paid") return;
  const message = `Payfast refund failed (${response.status}): ${text.slice(0, 300)}`;
  if (outcome === "rejected") throw new PayfastRefundRejected(message);
  throw new Error(`${message}; the refund may or may not have gone through`);
}

/**
 * Payfast refused the refund, so no money moved and it is safe to send again. Any other failure
 * (a timeout, a dropped connection, a 5xx) leaves it unknown whether the refund was paid.
 */
export class PayfastRefundRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayfastRefundRejected";
  }
}

/** A 4xx means Payfast turned the request down; 408 (timed out) and 5xx leave it unknown. */
export function refundDefinitelyRejected(status: number): boolean {
  return status >= 400 && status < 500 && status !== 408;
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
