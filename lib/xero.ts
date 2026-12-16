import { decryptString, encryptString } from "./crypto";
import { admin, logIfFailed, must } from "./db";
import { forLog } from "./redact";

/** An outside service that hasn't answered by then is treated as down, so a hung call can't hold the worker. */
const OUTBOUND_TIMEOUT_MS = 20_000;

type Connection = {
  refresh_token_ciphertext: string;
  tenant_id: string;
  pays_tax: boolean;
  sales_tax_type: string | null;
  /** The access token every server instance shares, and when it stops being usable. */
  access_token_ciphertext: string | null;
  access_expires_at: string | null;
};

type Token = {
  accessToken: string;
  tenantId: string;
  paysTax: boolean;
  taxType: string | null;
};

export async function xeroConfigured(): Promise<boolean> {
  const { data } = await admin().from("xero_connections").select("id").eq("id", 1).maybeSingle();
  return Boolean(data && process.env.XERO_CLIENT_ID && process.env.XERO_CLIENT_SECRET);
}

async function connection(): Promise<Connection> {
  const { data, error } = await admin().from("xero_connections").select("*").eq("id", 1).single();
  if (error || !data) throw new Error("Xero is not connected");
  return data as Connection;
}

/** A shared access token is replaced this long before Xero says it expires. */
const EXPIRY_MARGIN_MS = 2 * 60 * 1000;
/** Longer than one refresh can take (the Xero call times out after 20 seconds). */
const REFRESH_LOCK_SECONDS = 30;
/** How long an instance waits for another one's refresh before giving up. */
const REFRESH_WAIT_MS = 35_000;

function sharedAccessToken(row: Connection): string | null {
  if (!row.access_token_ciphertext || !row.access_expires_at) return null;
  if (new Date(row.access_expires_at).getTime() - EXPIRY_MARGIN_MS <= Date.now()) return null;
  return decryptString(row.access_token_ciphertext);
}

function toToken(accessToken: string, row: Connection): Token {
  return { accessToken, tenantId: row.tenant_id, paysTax: row.pays_tax, taxType: row.sales_tax_type };
}

/**
 * An access token for Xero. One token is shared by every server instance through the
 * xero_connections row. Xero rotates the refresh token each time it is used, so only the
 * instance holding the refresh lock may refresh; the others wait for its new token.
 */
async function token(): Promise<Token> {
  const deadline = Date.now() + REFRESH_WAIT_MS;
  for (;;) {
    const row = await connection();
    const shared = sharedAccessToken(row);
    if (shared) return toToken(shared, row);
    const { data: locked, error } = await admin().rpc("xero_try_refresh_lock", { p_seconds: REFRESH_LOCK_SECONDS });
    if (error) throw new Error(`Could not refresh the Xero connection: ${error.message}`);
    if (locked) return refreshAccessToken();
    if (Date.now() > deadline) throw new Error("Xero is busy reconnecting. Try again in a minute.");
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/** Refreshes the shared token. Only called while holding the refresh lock, which it releases. */
async function refreshAccessToken(): Promise<Token> {
  let released = false;
  try {
    // Another instance may have finished a refresh just before this one took the lock.
    const row = await connection();
    const shared = sharedAccessToken(row);
    if (shared) return toToken(shared, row);
    const response = await fetch("https://identity.xero.com/connect/token", {
      signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: decryptString(row.refresh_token_ciphertext),
        client_id: process.env.XERO_CLIENT_ID ?? "",
        client_secret: process.env.XERO_CLIENT_SECRET ?? "",
      }),
    });
    const json = (await response.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
    if (!response.ok || !json.access_token) {
      throw new Error(json.error ?? "Xero token refresh failed");
    }
    const expiresAt = new Date(Date.now() + (json.expires_in ?? 1800) * 1000);
    // Xero has already retired the old refresh token, so losing the new one disconnects Xero.
    // Saved with the access token and the lock release in one write.
    await must(
      admin()
        .from("xero_connections")
        .update({
          ...(json.refresh_token ? { refresh_token_ciphertext: encryptString(json.refresh_token) } : {}),
          access_token_ciphertext: encryptString(json.access_token),
          access_expires_at: expiresAt.toISOString(),
          refresh_locked_until: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1),
      "Could not save the Xero connection",
    );
    released = true;
    return toToken(json.access_token, row);
  } finally {
    if (!released) {
      await logIfFailed(admin().from("xero_connections").update({ refresh_locked_until: null }).eq("id", 1), "Releasing the Xero refresh lock");
    }
  }
}

/** Stops every instance using the shared access token, e.g. after Xero refused it. */
async function forgetAccessToken(): Promise<void> {
  await logIfFailed(
    admin().from("xero_connections").update({ access_token_ciphertext: null, access_expires_at: null }).eq("id", 1),
    "Clearing the Xero access token",
  );
}

/** For the admin Connections tab: checks the stored connection still works by reading the organisation's name. */
export async function xeroStatus(): Promise<{ organisation: string; paysTax: boolean }> {
  const auth = await token();
  const response = await xeroFetch("/Organisation", { method: "GET" }, auth);
  if (!response.ok) {
    if (response.status === 401) await forgetAccessToken();
    throw new Error(`Xero answered ${response.status}`);
  }
  const json = (await response.json()) as { Organisations?: { Name?: string; PaysTax?: boolean }[] };
  const org = json.Organisations?.[0];
  return { organisation: org?.Name ?? "Unknown organisation", paysTax: Boolean(org?.PaysTax) };
}

/** idempotencyKey makes Xero return the first result if the same write is sent again. */
async function xeroFetch(path: string, init: RequestInit, auth: Token, idempotencyKey?: string): Promise<Response> {
  return fetch(`https://api.xero.com/api.xro/2.0${path}`, {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    ...init,
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      "Xero-Tenant-Id": auth.tenantId,
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
      ...(init.headers ?? {}),
    },
  });
}

/** Finds the Xero contact by email or creates it. A VAT number, when given, is kept on the contact for invoices. */
export async function upsertXeroContact(name: string, email: string, taxNumber?: string): Promise<string> {
  const auth = await token();
  const found = await xeroFetch(`/Contacts?where=EmailAddress=="${email}"`, { method: "GET" }, auth);
  const foundJson = (await found.json()) as { Contacts?: { ContactID: string; TaxNumber?: string }[] };
  const existing = foundJson.Contacts?.[0];
  if (existing) {
    if (taxNumber && existing.TaxNumber !== taxNumber) {
      await xeroFetch(
        "/Contacts",
        { method: "POST", body: JSON.stringify({ Contacts: [{ ContactID: existing.ContactID, TaxNumber: taxNumber }] }) },
        auth,
      );
    }
    return existing.ContactID;
  }
  const created = await xeroFetch(
    "/Contacts",
    { method: "POST", body: JSON.stringify({ Contacts: [{ Name: name, EmailAddress: email, ...(taxNumber ? { TaxNumber: taxNumber } : {}) }] }) },
    auth,
  );
  const json = (await created.json()) as { Contacts?: { ContactID: string }[] };
  const id = json.Contacts?.[0]?.ContactID;
  if (!id) throw new Error("Xero did not return a contact");
  return id;
}

/** The sales account invoice lines go to. */
export function salesAccountCode(): string {
  return process.env.XERO_SALES_ACCOUNT_CODE?.trim() || "200";
}

/** Downloads' own sales account, so Xero can report them apart from courses; the usual one when unset. */
export function downloadsAccountCode(): string {
  return process.env.XERO_DOWNLOADS_ACCOUNT_CODE?.trim() || salesAccountCode();
}

export async function createPaidInvoice(input: {
  contactId: string;
  description: string;
  quantity: number;
  unitAmount: number;
  /** The first line's sales account, when not the usual one (salesAccountCode). */
  accountCode?: string;
  /** More lines after the first, e.g. the lapsed extension admin fee. */
  extraLines?: { description: string; quantity: number; unitAmount: number; accountCode?: string }[];
  reference: string;
  /** Where the money arrived. Defaults to the Payfast clearing account, today, with no reference. */
  payment?: { via: "payfast" | "bank"; date?: string; reference?: string };
}): Promise<{ invoiceId: string }> {
  const auth = await token();
  const accountCode = await paymentAccount(input.payment?.via ?? "payfast");
  const taxType = auth.paysTax ? auth.taxType || "OUTPUT" : "NONE";
  // A retry after a crash must not create a second invoice for the same order.
  const existing = await findByReference<{ InvoiceID: string; Total: number; AmountDue: number }>(
    "Invoices",
    input.reference,
    auth,
  );
  const invoice = existing ?? (await createInvoice());
  if (invoice.AmountDue === undefined || invoice.AmountDue > 0) {
    const paid = await xeroFetch(
      "/Payments",
      {
        method: "POST",
        body: JSON.stringify({
          Payments: [
            {
              Invoice: { InvoiceID: invoice.InvoiceID },
              Account: { Code: accountCode },
              Amount: invoice.AmountDue ?? invoice.Total,
              Date: (input.payment?.date ?? new Date().toISOString()).slice(0, 10),
              ...(input.payment?.reference ? { Reference: input.payment.reference.slice(0, 255) } : {}),
            },
          ],
        }),
      },
      auth,
      `payment-${input.reference}`,
    );
    if (!paid.ok) throw new Error("Xero payment was not recorded");
  }
  if (!existing) {
    await xeroFetch(`/Invoices/${invoice.InvoiceID}/Email`, { method: "POST" }, auth, `email-${input.reference}`);
  }
  return { invoiceId: invoice.InvoiceID };

  async function createInvoice(): Promise<{ InvoiceID: string; Total: number; AmountDue?: number }> {
    const created = await xeroFetch(
      "/Invoices",
      {
        method: "POST",
        body: JSON.stringify({
          Invoices: [
            {
              Type: "ACCREC",
              Contact: { ContactID: input.contactId },
              LineAmountTypes: auth.paysTax ? "Inclusive" : "NoTax",
              Reference: input.reference,
              Status: "AUTHORISED",
              LineItems: [
                ...[
                  { description: input.description, quantity: input.quantity, unitAmount: input.unitAmount, accountCode: input.accountCode },
                  ...(input.extraLines ?? []),
                ].map((line) => ({
                  Description: line.description,
                  Quantity: line.quantity,
                  UnitAmount: line.unitAmount,
                  AccountCode: line.accountCode ?? salesAccountCode(),
                  TaxType: taxType,
                })),
              ],
            },
          ],
        }),
      },
      auth,
      `invoice-${input.reference}`,
    );
    const json = (await created.json()) as {
      Invoices?: { InvoiceID: string; Total: number; AmountDue?: number }[];
      Elements?: { ValidationErrors?: { Message: string }[] }[];
    };
    const made = json.Invoices?.[0];
    if (!made) {
      throw new Error(json.Elements?.[0]?.ValidationErrors?.[0]?.Message ?? "Xero invoice failed");
    }
    return made;
  }
}

/** The Xero account money moves through: Payfast's clearing account, or the bank account for EFT, cash and bank refunds. */
async function paymentAccount(via: "payfast" | "bank"): Promise<string> {
  const { data } = await admin().from("platform_settings").select("xero_clearing_account_code, xero_bank_account_code").eq("id", 1).single();
  const code = (via === "payfast" ? data?.xero_clearing_account_code : data?.xero_bank_account_code) as string | undefined;
  if (!code) {
    throw new Error(
      via === "payfast"
        ? "Set the Payfast clearing account code (Profile → Admin) before payments can be recorded in Xero"
        : "Set the Xero bank account code (Profile → Admin) before EFT, cash or bank refunds can be recorded in Xero",
    );
  }
  return code;
}

async function findByReference<T>(kind: "Invoices" | "CreditNotes", reference: string, auth: Token): Promise<T | null> {
  const where = encodeURIComponent(`Reference=="${reference.replaceAll('"', "")}"`);
  const response = await xeroFetch(`/${kind}?where=${where}`, { method: "GET" }, auth);
  if (!response.ok) throw new Error(`Xero ${kind} lookup failed (${response.status})`);
  const json = (await response.json()) as Record<string, (T & { Status?: string })[] | undefined>;
  return json[kind]?.find((item) => item.Status !== "VOIDED" && item.Status !== "DELETED") ?? null;
}

/**
 * Records money paid back to a customer: a credit note for the amount, then a refund payment on it
 * out of the account the money left from (Payfast clearing, or the bank). The original invoice is
 * already paid, so the credit isn't allocated to it. Safe to retry: the reference finds what exists.
 */
export async function createCreditNote(input: {
  contactId: string;
  /**
   * The invoice being refunded. It's already paid, so Xero can't allocate the credit note to it;
   * instead the credit note names it, and both carry a history note pointing at the other.
   */
  invoiceId: string;
  description: string;
  amount: number;
  /** Unique per refund. Stored on the credit note so a retry finds it instead of making another. */
  reference: string;
  /** Where the refund was paid from. Defaults to Payfast. */
  refund?: { via: "payfast" | "bank"; date?: string; reference?: string };
}): Promise<string> {
  const auth = await token();
  const accountCode = await paymentAccount(input.refund?.via ?? "payfast");
  const existing = await findByReference<{ CreditNoteID: string; RemainingCredit?: number }>(
    "CreditNotes",
    input.reference,
    auth,
  );
  if (existing && existing.RemainingCredit === 0) return existing.CreditNoteID;
  const id = existing?.CreditNoteID ?? (await createCredit());
  const paid = await xeroFetch(
    "/Payments",
    {
      method: "PUT",
      body: JSON.stringify({
        Payments: [
          {
            CreditNote: { CreditNoteID: id },
            Account: { Code: accountCode },
            Amount: existing?.RemainingCredit ?? input.amount,
            Date: (input.refund?.date ?? new Date().toISOString()).slice(0, 10),
            Reference: (input.refund?.reference || `Refund ${input.reference}`).slice(0, 255),
          },
        ],
      }),
    },
    auth,
    `refund-payment-${input.reference}`,
  );
  if (!paid.ok) {
    const detail = (await paid.json().catch(() => ({}))) as { Elements?: { ValidationErrors?: { Message: string }[] }[]; Message?: string };
    throw new Error(`Xero refund payment failed: ${detail.Elements?.[0]?.ValidationErrors?.[0]?.Message ?? detail.Message ?? paid.status}`);
  }
  return id;

  async function createCredit(): Promise<string> {
    const taxType = auth.paysTax ? auth.taxType || "OUTPUT" : "NONE";
    const invoiceNumber = await numberOfInvoice(input.invoiceId, auth);
    const invoiceName = invoiceNumber ? `invoice ${invoiceNumber}` : "the original invoice";
    const created = await xeroFetch(
      "/CreditNotes",
      {
        method: "POST",
        body: JSON.stringify({
          CreditNotes: [
            {
              Type: "ACCRECCREDIT",
              Contact: { ContactID: input.contactId },
              Reference: input.reference,
              Status: "AUTHORISED",
              LineAmountTypes: auth.paysTax ? "Inclusive" : "NoTax",
              LineItems: [
                {
                  Description: `${input.description} (refund on ${invoiceName})`,
                  Quantity: 1,
                  UnitAmount: input.amount,
                  AccountCode: process.env.XERO_SALES_ACCOUNT_CODE ?? "200",
                  TaxType: taxType,
                },
              ],
            },
          ],
        }),
      },
      auth,
      `credit-${input.reference}`,
    );
    const json = (await created.json()) as { CreditNotes?: { CreditNoteID: string; CreditNoteNumber?: string }[] };
    const createdId = json.CreditNotes?.[0]?.CreditNoteID;
    if (!createdId) throw new Error("Xero credit note failed");
    const creditName = json.CreditNotes?.[0]?.CreditNoteNumber ? `credit note ${json.CreditNotes[0].CreditNoteNumber}` : "a credit note";
    await addHistory(`/CreditNotes/${createdId}`, `Refund on ${invoiceName}.`, auth);
    await addHistory(`/Invoices/${input.invoiceId}`, `R${input.amount.toFixed(2)} refunded by ${creditName}.`, auth);
    return createdId;
  }
}

/** An invoice's number (e.g. INV-0012), or null if Xero doesn't give it; never throws. */
async function numberOfInvoice(invoiceId: string, auth: Token): Promise<string | null> {
  try {
    const response = await xeroFetch(`/Invoices/${encodeURIComponent(invoiceId)}`, { method: "GET" }, auth);
    if (!response.ok) return null;
    const json = (await response.json()) as { Invoices?: { InvoiceNumber?: string }[] };
    return json.Invoices?.[0]?.InvoiceNumber ?? null;
  } catch {
    return null;
  }
}

/** Adds a note to a Xero document's history. Only a convenience for the reader: a failure is logged, not thrown. */
async function addHistory(path: string, details: string, auth: Token): Promise<void> {
  try {
    const response = await xeroFetch(`${path}/History`, { method: "PUT", body: JSON.stringify({ HistoryRecords: [{ Details: details.slice(0, 250) }] }) }, auth);
    if (!response.ok) console.error(`Xero history note on ${path} failed (${response.status})`);
  } catch (error) {
    console.error(`Xero history note on ${path} failed`, forLog(error));
  }
}

export async function exchangeXeroCode(code: string, redirectUri: string): Promise<void> {
  const response = await fetch("https://identity.xero.com/connect/token", {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: process.env.XERO_CLIENT_ID ?? "",
      client_secret: process.env.XERO_CLIENT_SECRET ?? "",
    }),
  });
  const json = (await response.json()) as { access_token?: string; refresh_token?: string };
  if (!json.access_token || !json.refresh_token) throw new Error("Xero authorisation failed");
  const connections = await fetch("https://api.xero.com/connections", {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    headers: { Authorization: `Bearer ${json.access_token}` },
  });
  const list = (await connections.json()) as { tenantId: string }[];
  const tenantId = list[0]?.tenantId;
  if (!tenantId) throw new Error("No Xero organisation on this connection");
  const org = await fetch("https://api.xero.com/api.xro/2.0/Organisation", {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${json.access_token}`,
      "Xero-Tenant-Id": tenantId,
      Accept: "application/json",
    },
  });
  const orgJson = (await org.json()) as { Organisations?: { PaysTax?: boolean }[] };
  const rates = await fetch("https://api.xero.com/api.xro/2.0/TaxRates", {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${json.access_token}`,
      "Xero-Tenant-Id": tenantId,
      Accept: "application/json",
    },
  });
  const rateJson = (await rates.json()) as {
    TaxRates?: { Name: string; TaxType: string; Status: string; ReportTaxType: string }[];
  };
  const sales = (rateJson.TaxRates ?? []).filter(
    (rate) => rate.Status === "ACTIVE" && rate.ReportTaxType === "OUTPUT",
  );
  await must(admin().from("xero_connections").upsert({
    id: 1,
    refresh_token_ciphertext: encryptString(json.refresh_token),
    tenant_id: tenantId,
    pays_tax: Boolean(orgJson.Organisations?.[0]?.PaysTax),
    sales_tax_type: sales[0]?.TaxType ?? null,
    tax_rates: sales.map((rate) => ({ name: rate.Name, taxType: rate.TaxType })),
    // A new connection: the old shared access token belongs to the previous one.
    access_token_ciphertext: null,
    access_expires_at: null,
    refresh_locked_until: null,
    updated_at: new Date().toISOString(),
  }), "Could not save the Xero connection");
}


/** An invoice as a PDF (base64), for attaching to the receipt; null if Xero doesn't give it. */
export async function invoicePdf(invoiceId: string): Promise<string | null> {
  const auth = await token();
  const pdf = await fetch(`https://api.xero.com/api.xro/2.0/Invoices/${invoiceId}`, {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      "Xero-Tenant-Id": auth.tenantId,
      Accept: "application/pdf",
    },
  });
  return pdf.ok ? Buffer.from(await pdf.arrayBuffer()).toString("base64") : null;
}

/** A link to Xero's online copy of an invoice, which the customer can view, download as PDF or print. */
export async function xeroOnlineInvoiceUrl(invoiceId: string): Promise<string> {
  const auth = await token();
  const response = await xeroFetch(`/Invoices/${encodeURIComponent(invoiceId)}/OnlineInvoice`, { method: "GET" }, auth);
  if (!response.ok) throw new Error(`Xero could not open the invoice (${response.status})`);
  const json = (await response.json()) as { OnlineInvoices?: { OnlineInvoiceUrl?: string }[] };
  const url = json.OnlineInvoices?.[0]?.OnlineInvoiceUrl;
  if (!url) throw new Error("Xero did not return a link for this invoice");
  return url;
}

/** Cached Xero Organisation.PaysTax. False until Xero is connected or while the company is not registered. */
export async function pricesIncludeVat(): Promise<boolean> {
  const { data } = await admin().from("xero_connections").select("pays_tax").eq("id", 1).maybeSingle();
  return Boolean(data?.pays_tax);
}
