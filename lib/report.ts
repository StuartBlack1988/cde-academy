// Rules for the organisation progress report. Pure, so they can be unit-tested.

export type Pace = "completed" | "on_track" | "behind" | "at_risk";

export type ReportRow = {
  enrolmentId: string;
  name: string;
  email: string;
  courseTitle: string;
  startedAt: string;
  accessEndsAt: string;
  progress: number;
  completed: boolean;
  daysLeft: number;
  extensions: number;
  extensionMonths: number;
  pace: Pace;
  /** When this row's progress was read from TalentLMS; null if it never has been. */
  syncedAt: string | null;
};

export type ReportSummary = {
  learners: number;
  averageProgress: number;
  onTrack: number;
  behind: number;
  atRisk: number;
  completed: number;
  endingSoon: number;
};

export type ProgressReport = {
  organisation: string;
  generatedAt: string;
  /** The oldest progress reading in the report, so the footer never overstates freshness. */
  dataAsOf: string | null;
  /** Some rows have never been read from TalentLMS. */
  missingSync: boolean;
  rows: ReportRow[];
  summary: ReportSummary;
};

const DAY_MS = 24 * 60 * 60 * 1000;
/** Access ending within this many days counts as ending soon. */
export const ENDING_SOON_DAYS = 30;

/** Whole days of access left, counting a part day as a day. Never negative. */
export function daysLeft(accessEndsAt: Date, now: Date): number {
  return Math.max(0, Math.ceil((accessEndsAt.getTime() - now.getTime()) / DAY_MS));
}

/**
 * Progress compared with the share of the access period already used (extensions included).
 * Within 10 points of the straight-line pace is on track, within 30 is behind, further is at risk.
 * Unfinished with no time left is at risk.
 */
export function pace(input: { startedAt: Date; accessEndsAt: Date; progress: number; completed: boolean; now: Date }): Pace {
  if (input.completed || input.progress >= 100) return "completed";
  const total = input.accessEndsAt.getTime() - input.startedAt.getTime();
  if (total <= 0) return "at_risk";
  const used = Math.min(1, Math.max(0, (input.now.getTime() - input.startedAt.getTime()) / total));
  if (used >= 1) return "at_risk";
  const gap = used * 100 - input.progress;
  if (gap <= 10) return "on_track";
  if (gap <= 30) return "behind";
  return "at_risk";
}

export function summarise(rows: ReportRow[]): ReportSummary {
  const count = (value: Pace) => rows.filter((row) => row.pace === value).length;
  return {
    learners: rows.length,
    averageProgress: rows.length ? Math.round(rows.reduce((sum, row) => sum + row.progress, 0) / rows.length) : 0,
    onTrack: count("on_track"),
    behind: count("behind"),
    atRisk: count("at_risk"),
    completed: count("completed"),
    endingSoon: rows.filter((row) => !row.completed && row.daysLeft <= ENDING_SOON_DAYS).length,
  };
}

/** The oldest sync time among rows that have one. */
export function oldestSync(rows: { syncedAt: string | null }[]): string | null {
  const times = rows.map((row) => row.syncedAt).filter((value): value is string => Boolean(value));
  if (times.length === 0) return null;
  return times.reduce((oldest, value) => (new Date(value).getTime() < new Date(oldest).getTime() ? value : oldest));
}

/** Most urgent first: at risk, behind, on track, completed; then least time left. */
export function sortRows(rows: ReportRow[]): ReportRow[] {
  const rank: Record<Pace, number> = { at_risk: 0, behind: 1, on_track: 2, completed: 3 };
  return [...rows].sort((a, b) => rank[a.pace] - rank[b.pace] || a.daysLeft - b.daysLeft || a.name.localeCompare(b.name));
}

export const paceLabel: Record<Pace, string> = {
  completed: "Completed",
  on_track: "On track",
  behind: "Behind",
  at_risk: "At risk",
};

const ZONE = "Africa/Johannesburg";

export function reportDate(value: string): string {
  return new Date(value).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric", timeZone: ZONE });
}

export function reportDateTime(value: string): string {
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

/** "None", "1 (+3 mo)". */
export function extensionLabel(count: number, months: number): string {
  return count === 0 ? "None" : `${count} (+${months} mo)`;
}
