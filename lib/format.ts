// How money and dates are shown everywhere: pages, emails, reports and PDFs. Dates are always in
// South African time, so the server (UTC) and the browser agree on the day. Pure, so tests,
// lib/ code and components can all import it.

const ZONE = "Africa/Johannesburg";

/** R7 820,00 */
export function rands(cents: number): string {
  return `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** R7 820, for summaries and charts where cents are noise. */
export function randsWhole(cents: number): string {
  return `R${Math.round(cents / 100).toLocaleString("en-ZA")}`;
}

/** R7 820 for whole rands, R7 820,50 otherwise: for prices quoted in prose (Terms). */
export function randsInText(cents: number): string {
  return `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

/** 3 Dec 2026: tables, cards and lists. */
export function formatDate(value: string | Date): string {
  return new Date(value).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric", timeZone: ZONE });
}

/** 3 December 2026: emails and legal pages. */
export function formatDateLong(value: string | Date): string {
  return new Date(value).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric", timeZone: ZONE });
}

/** 3 Dec 2026, 14:05 */
export function formatDateTime(value: string | Date): string {
  return new Date(value).toLocaleString("en-ZA", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: ZONE,
  });
}

/** 3 Dec, 14:05: run logs, where the year is obvious. */
export function formatStamp(value: string | Date): string {
  return new Date(value).toLocaleString("en-ZA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: ZONE });
}

/** 14:05 */
export function formatTime(value: string | Date): string {
  return new Date(value).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit", timeZone: ZONE });
}

/** A YYYY-MM-DD calendar day as "Mon, 14 Dec 2026". */
export function formatDay(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: ZONE });
}

/** Today's date in South Africa as YYYY-MM-DD (en-CA formats that way), e.g. for date filters and inputs. */
export function todaySast(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: ZONE });
}

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
