// Pure helpers for course feedback: cleaning a submission and summarising responses.

export const FEEDBACK_LIMITS = { comment: 1000, testimonial: 600 } as const;

export type FeedbackInput = {
  courseRating?: number | null;
  academyRating?: number | null;
  courseComment?: string | null;
  academyComment?: string | null;
  testimonial?: string | null;
  testimonialConsent?: boolean;
};

export type CleanFeedback = {
  courseRating: number | null;
  academyRating: number | null;
  courseComment: string | null;
  academyComment: string | null;
  testimonial: string | null;
  testimonialConsent: boolean;
  skipped: boolean;
};

const rating = (value: number | null | undefined) => (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5 ? value : null);
const text = (value: string | null | undefined, max: number) => {
  const trimmed = (value ?? "").trim().replace(/\s+\n/g, "\n");
  return trimmed ? trimmed.slice(0, max) : null;
};

/** Keeps only what was filled in. Nothing filled in counts as skipping. Consent needs a testimonial. */
export function cleanFeedback(input: FeedbackInput): CleanFeedback {
  const clean = {
    courseRating: rating(input.courseRating),
    academyRating: rating(input.academyRating),
    courseComment: text(input.courseComment, FEEDBACK_LIMITS.comment),
    academyComment: text(input.academyComment, FEEDBACK_LIMITS.comment),
    testimonial: text(input.testimonial, FEEDBACK_LIMITS.testimonial),
  };
  const skipped = Object.values(clean).every((value) => value === null);
  return { ...clean, testimonialConsent: Boolean(clean.testimonial && input.testimonialConsent), skipped };
}

export type RatingSummary = {
  /** How many gave each rating, index 0 = 1 star … index 4 = 5 stars. */
  counts: [number, number, number, number, number];
  total: number;
  /** Mean rating to one decimal, or null with no ratings. */
  average: number | null;
};

export function summariseRatings(ratings: (number | null)[]): RatingSummary {
  const counts: RatingSummary["counts"] = [0, 0, 0, 0, 0];
  let sum = 0;
  for (const value of ratings) {
    if (value === null || value < 1 || value > 5) continue;
    counts[value - 1] += 1;
    sum += value;
  }
  const total = counts.reduce((a, b) => a + b, 0);
  return { counts, total, average: total ? Math.round((sum / total) * 10) / 10 : null };
}
