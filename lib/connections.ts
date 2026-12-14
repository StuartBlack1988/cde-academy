import { admin } from "./db";
import { payfastPing, payfastSandbox } from "./payfast";
import { talentConfigured, talentSiteInfo } from "./talent";
import { xeroStatus } from "./xero";

export type ConnectionState = "connected" | "warning" | "not_configured" | "down";

export type ConnectionStatus = {
  id: "xero" | "payfast" | "resend" | "talentlms";
  name: string;
  /** What the site uses it for. */
  role: string;
  state: ConnectionState;
  summary: string;
  details: string[];
  latencyMs: number | null;
  checkedAt: string;
};

const TIMEOUT_MS = 8000;

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`No answer within ${TIMEOUT_MS / 1000} seconds`)), TIMEOUT_MS)),
  ]);
}

type Result = Pick<ConnectionStatus, "state" | "summary" | "details">;

async function timed(
  base: Pick<ConnectionStatus, "id" | "name" | "role">,
  check: () => Promise<Result>,
): Promise<ConnectionStatus> {
  const started = Date.now();
  let result: Result;
  try {
    result = await withTimeout(check());
  } catch (error) {
    result = { state: "down", summary: "Not responding", details: [error instanceof Error ? error.message : String(error)] };
  }
  const measured = result.state === "connected" || result.state === "warning" || result.state === "down";
  return { ...base, ...result, latencyMs: measured ? Date.now() - started : null, checkedAt: new Date().toISOString() };
}

const missing = (names: string[]) => names.filter((name) => !process.env[name]);

async function checkXero(): Promise<Result> {
  const lacking = missing(["XERO_CLIENT_ID", "XERO_CLIENT_SECRET"]);
  if (lacking.length) return { state: "not_configured", summary: "Not set up", details: [`Missing settings: ${lacking.join(", ")}`] };
  const { data } = await admin().from("xero_connections").select("updated_at").eq("id", 1).maybeSingle();
  if (!data) return { state: "not_configured", summary: "Not connected", details: ["Use Connect Xero to link the organisation."] };
  const org = await xeroStatus();
  return {
    state: "connected",
    summary: `Connected to ${org.organisation}`,
    details: [org.paysTax ? "Registered for VAT, so prices include VAT." : "Not registered for VAT."],
  };
}

async function checkPayfast(): Promise<Result> {
  const lacking = missing(["PAYFAST_MERCHANT_ID", "PAYFAST_MERCHANT_KEY"]);
  const mode = payfastSandbox() ? "Sandbox (test payments only)" : "Live";
  if (lacking.length) return { state: "not_configured", summary: "Not set up", details: [`Missing settings: ${lacking.join(", ")}`] };
  await payfastPing();
  return {
    state: payfastSandbox() && process.env.VERCEL_ENV === "production" ? "warning" : "connected",
    summary: payfastSandbox() ? "Connected to the sandbox" : "Connected",
    details: [
      `Mode: ${mode}`,
      ...(payfastSandbox() && process.env.VERCEL_ENV === "production" ? ["The live site is using Payfast's sandbox, so no real payments are taken."] : []),
      ...(process.env.PAYFAST_PASSPHRASE ? [] : ["No passphrase set."]),
    ],
  };
}

async function checkResend(): Promise<Result> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    return {
      state: process.env.NODE_ENV === "production" ? "down" : "not_configured",
      summary: "Not set up",
      details: [process.env.NODE_ENV === "production" ? "Emails can't be sent." : "Emails are written to the server log instead of sent."],
    };
  }
  const response = await fetch("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${key}` }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
  const json = (await response.json().catch(() => ({}))) as { name?: string; message?: string; data?: { name: string; status: string }[] };
  const from = `Sending from ${process.env.EMAIL_FROM ?? "CDE Academy <academy@cdediabetes.co.za>"}`;
  // A sending-only key can't list domains, but answering this way proves the key is valid.
  if (response.status === 401 && json.name === "restricted_api_key") return { state: "connected", summary: "Connected", details: [from, "Key can send email only."] };
  if (!response.ok) throw new Error(`Resend answered ${response.status}${json.message ? `: ${json.message}` : ""}`);
  const domains = json.data ?? [];
  const unverified = domains.filter((domain) => domain.status !== "verified");
  return {
    state: unverified.length ? "warning" : "connected",
    summary: unverified.length ? "Connected, but a domain isn't verified" : "Connected",
    details: [from, ...domains.map((domain) => `${domain.name}: ${domain.status.replace(/_/g, " ")}`)],
  };
}

async function checkTalent(): Promise<Result> {
  if (!talentConfigured()) return { state: "not_configured", summary: "Not set up", details: ["Missing settings: TALENTLMS_DOMAIN, TALENTLMS_API_KEY"] };
  const info = await talentSiteInfo();
  return {
    state: "connected",
    summary: `Connected to ${info.domain}`,
    details: [
      ...(info.users !== null ? [`${info.users} users`] : []),
      ...(info.courses !== null ? [`${info.courses} courses`] : []),
    ],
  };
}

/**
 * Checks the outside services the site relies on, all at once. Never throws.
 * Supabase and Vercel aren't listed: if either were down, this page couldn't load to show it.
 */
export async function checkConnections(): Promise<ConnectionStatus[]> {
  return Promise.all([
    timed({ id: "xero", name: "Xero", role: "Invoices and credit notes" }, checkXero),
    timed({ id: "payfast", name: "Payfast", role: "Payments and refunds" }, checkPayfast),
    timed({ id: "resend", name: "Resend", role: "Email" }, checkResend),
    timed({ id: "talentlms", name: "TalentLMS", role: "Course delivery" }, checkTalent),
  ]);
}
