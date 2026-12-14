import { createHash } from "crypto";

/** An outside service that hasn't answered by then is treated as down, so a hung call can't hold the worker. */
const OUTBOUND_TIMEOUT_MS = 20_000;

export type PayfastFields = Record<string, string>;

/** PHP urlencode: spaces as +, then Payfast's signature string. */
export function payfastEncode(value: string): string {
  return encodeURIComponent(value.trim()).replace(/%20/g, "+");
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
  const merchantId = requiredEnv("PAYFAST_MERCHANT_ID");
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const headers: PayfastFields = { "merchant-id": merchantId, version: "v1", timestamp };
  const signature = payfastSignature(headers, process.env.PAYFAST_PASSPHRASE ?? "");
  const response = await fetch(`${payfastApiUrl()}/ping${payfastSandbox() ? "?testing=true" : ""}`, {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    headers: { ...headers, signature },
    cache: "no-store",
  });
  const text = (await response.text()).trim();
  if (!response.ok) throw new Error(`Payfast answered ${response.status}${text ? `: ${text.slice(0, 120)}` : ""}`);
  return text.replace(/^"|"$/g, "");
}

export async function refundPayfastPayment(pfPaymentId: string, amountCents: number): Promise<string> {
  const merchantId = requiredEnv("PAYFAST_MERCHANT_ID");
  const passphrase = process.env.PAYFAST_PASSPHRASE ?? "";
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "+00:00");
  const headers: PayfastFields = {
    "merchant-id": merchantId,
    version: "v1",
    timestamp,
  };
  const signature = payfastSignature(
    { ...headers, amount: String(amountCents) },
    passphrase,
  );
  let response: Response;
  try {
    response = await fetch(`${payfastApiUrl()}/refunds/${encodeURIComponent(pfPaymentId)}`, {
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      method: "POST",
      headers: {
        "merchant-id": merchantId,
        version: "v1",
        timestamp,
        signature,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ amount: amountCents }),
    });
  } catch (error) {
    // A timeout or dropped connection: the request may have reached Payfast and been paid.
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`No answer from Payfast (${reason}); the refund may or may not have gone through`);
  }
  const text = await response.text().catch(() => "");
  if (!response.ok) {
    const message = `Payfast refund failed (${response.status}): ${text.slice(0, 300)}`;
    if (refundDefinitelyRejected(response.status)) throw new PayfastRefundRejected(message);
    throw new Error(`${message}; the refund may or may not have gone through`);
  }
  // Paid. An answer that can't be read must not make the refund look failed.
  try {
    const json = JSON.parse(text) as { data?: { pf_refund_id?: string }; pf_refund_id?: string };
    return json.data?.pf_refund_id ?? json.pf_refund_id ?? pfPaymentId;
  } catch {
    return pfPaymentId;
  }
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
