import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanFeedback, FEEDBACK_LIMITS, summariseRatings } from "../lib/feedback-math.ts";

describe("course feedback", () => {
  it("keeps only what was filled in", () => {
    const clean = cleanFeedback({ courseRating: 4, academyRating: null, courseComment: "  Clear and practical.  ", academyComment: "   ", testimonial: "" });
    assert.deepEqual(clean, {
      courseRating: 4,
      academyRating: null,
      courseComment: "Clear and practical.",
      academyComment: null,
      testimonial: null,
      testimonialConsent: false,
      skipped: false,
    });
  });

  it("treats an empty submission as skipped", () => {
    assert.equal(cleanFeedback({}).skipped, true);
    assert.equal(cleanFeedback({ courseComment: "  ", testimonialConsent: true }).skipped, true);
  });

  it("ignores ratings outside 1 to 5", () => {
    const clean = cleanFeedback({ courseRating: 6, academyRating: 2.5 });
    assert.equal(clean.courseRating, null);
    assert.equal(clean.academyRating, null);
    assert.equal(clean.skipped, true);
  });

  it("gives consent to publish only with a testimonial", () => {
    assert.equal(cleanFeedback({ testimonialConsent: true, courseRating: 5 }).testimonialConsent, false);
    assert.equal(cleanFeedback({ testimonialConsent: true, testimonial: "Loved it" }).testimonialConsent, true);
  });

  it("shortens long text", () => {
    assert.equal(cleanFeedback({ testimonial: "x".repeat(5000) }).testimonial?.length, FEEDBACK_LIMITS.testimonial);
  });

  it("summarises ratings", () => {
    assert.deepEqual(summariseRatings([5, 4, 4, null, 1]), { counts: [1, 0, 0, 2, 1], total: 4, average: 3.5 });
    assert.deepEqual(summariseRatings([]), { counts: [0, 0, 0, 0, 0], total: 0, average: null });
  });
});
