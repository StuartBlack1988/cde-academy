// Dates and times as shown in the admin portal, always in South African time.

const zone = "Africa/Johannesburg";

/** A YYYY-MM-DD date, e.g. "Mon, 14 Dec 2026". */
export function day(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: zone });
}

export function time(value: string): string {
  return new Date(value).toLocaleTimeString("en-ZA", { hour: "2-digit", minute: "2-digit", timeZone: zone });
}

export function stamp(value: string): string {
  return new Date(value).toLocaleString("en-ZA", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zone });
}
