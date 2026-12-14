import { decryptString, encryptString } from "./crypto";
import { admin, must } from "./db";

/** An outside service that hasn't answered by then is treated as down, so a hung call can't hold the worker. */
const OUTBOUND_TIMEOUT_MS = 20_000;

type Connection = {
  refresh_token_ciphertext: string;
  tenant_id: string;
  pays_tax: boolean;
  sales_tax_type: string | null;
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

let cachedToken: { token: Token; expiresAt: number } | null = null;

async function token(): Promise<Token> {
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.token;
  const row = await connection();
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
  const json = (await response.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string };
  if (!response.ok || !json.access_token) {
    throw new Error(json.error ?? "Xero token refresh failed");
  }
  if (json.refresh_token) {
    // Xero has already retired the old refresh token, so losing this one disconnects Xero.
    await must(
      admin()
        .from("xero_connections")
        .update({
          refresh_token_ciphertext: encryptString(json.refresh_token),
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1),
      "Could not save the Xero connection",
    );
  }
  const fresh = {
    accessToken: json.access_token,
    tenantId: row.tenant_id,
    paysTax: row.pays_tax,
    taxType: row.sales_tax_type,
  };
  // Access tokens last 30 minutes; keep one for a little less, per server instance.
  cachedToken = { token: fresh, expiresAt: Date.now() + Math.max(60, (json.expires_in ?? 1800) - 120) * 1000 };
  return fresh;
}

/** For the admin Connections tab: checks the stored connection still works by reading the organisation's name. */
export async function xeroStatus(): Promise<{ organisation: string; paysTax: boolean }> {
  const auth = await token();
  const response = await xeroFetch("/Organisation", { method: "GET" }, auth);
  if (!response.ok) {
    cachedToken = null;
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

export async function createPaidInvoice(input: {
  contactId: string;
  description: string;
  quantity: number;
  unitAmount: number;
  reference: string;
  /** Where the money arrived. Defaults to the Payfast clearing account, today, with no reference. */
  payment?: { via: "payfast" | "bank"; date?: string; reference?: string };
}): Promise<{ invoiceId: string; pdfBase64: string | null }> {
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
  let pdfBase64: string | null = null;
  const pdf = await fetch(`https://api.xero.com/api.xro/2.0/Invoices/${invoice.InvoiceID}`, {
    signal: AbortSignal.timeout(OUTBOUND_TIMEOUT_MS),
    headers: {
      Authorization: `Bearer ${auth.accessToken}`,
      "Xero-Tenant-Id": auth.tenantId,
      Accept: "application/pdf",
    },
  });
  if (pdf.ok) {
    pdfBase64 = Buffer.from(await pdf.arrayBuffer()).toString("base64");
  }
  return { invoiceId: invoice.InvoiceID, pdfBase64 };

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
                {
                  Description: input.description,
                  Quantity: input.quantity,
                  UnitAmount: input.unitAmount,
                  AccountCode: process.env.XERO_SALES_ACCOUNT_CODE ?? "200",
                  TaxType: taxType,
                },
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
  /** The invoice being refunded; named in the credit note for the record. */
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
                  Description: input.description,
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
    const json = (await created.json()) as { CreditNotes?: { CreditNoteID: string }[] };
    const createdId = json.CreditNotes?.[0]?.CreditNoteID;
    if (!createdId) throw new Error("Xero credit note failed");
    return createdId;
  }
}

export async function exchangeXeroCode(code: string, redirectUri: string): Promise<void> {
  cachedToken = null;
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
    updated_at: new Date().toISOString(),
  }), "Could not save the Xero connection");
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
