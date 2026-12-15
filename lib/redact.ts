// Text bound for the server log, with personal details masked. Pure, so it can be unit-tested.

/**
 * Masks email addresses in text bound for the server log, which Vercel keeps outside our control
 * (POPIA s 19): "jane.doe@clinic.co.za" becomes "j***@clinic.co.za". The domain stays, for debugging.
 */
export function redact(text: string): string {
  return text.replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, "$1***@$2");
}

/** An error's message, or the value itself, as text safe for the log. */
export function forLog(error: unknown): string {
  return redact(error instanceof Error ? error.message : typeof error === "string" ? error : JSON.stringify(error) ?? String(error));
}
