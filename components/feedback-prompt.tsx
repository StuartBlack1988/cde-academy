"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { FEEDBACK_LIMITS } from "@/lib/feedback-math";
import { useSubmit } from "@/lib/use-submit";
import { Modal } from "./modal";
import { FormStatus } from "./ui";

const RATING_WORDS = ["Poor", "Fair", "Good", "Very good", "Excellent"];

// Set once a feedback prompt has been shown in this browser session, so someone with several
// completed courses isn't shown one prompt after another; the next waits for their next visit.
const ASKED_THIS_SESSION = "cde-feedback-asked";

/** Five stars as a radio group, so it works from the keyboard and with a screen reader, plus Clear. */
function Stars({ name, label, value, onChange }: { name: string; label: string; value: number | null; onChange: (value: number | null) => void }) {
  return (
    <fieldset className="m-0 grid gap-1 border-0 p-0">
      <legend className="text-sm font-semibold text-navy">{label}</legend>
      <div className="flex flex-wrap items-center gap-1">
        {[1, 2, 3, 4, 5].map((star) => (
          <label
            key={star}
            className="m-0 cursor-pointer rounded-md p-0.5 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-blue"
          >
            <input type="radio" name={name} value={star} checked={value === star} onChange={() => onChange(star)} className="sr-only" />
            {/* Unselected outlines are ink/60: at least 3:1 on white, as a control's parts must be (WCAG 1.4.11). */}
            <svg viewBox="0 0 24 24" aria-hidden="true" className={`h-7 w-7 ${value !== null && star <= value ? "fill-amber-400 stroke-amber-600" : "fill-transparent stroke-ink/60"}`} strokeWidth={1.5}>
              <path strokeLinejoin="round" d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />
            </svg>
            <span className="sr-only">
              {star} {star === 1 ? "star" : "stars"}, {RATING_WORDS[star - 1]}
            </span>
          </label>
        ))}
        <span className="ml-2 text-sm text-ink/75" aria-hidden="true">
          {value ? RATING_WORDS[value - 1] : ""}
        </span>
        {value ? (
          <button
            type="button"
            className="ml-auto border-0 bg-transparent p-0 text-sm font-semibold text-navy underline shadow-none hover:bg-transparent"
            onClick={() => onChange(null)}
          >
            Clear<span className="sr-only"> the rating for {label}</span>
          </button>
        ) : null}
      </div>
    </fieldset>
  );
}

/**
 * Asks a learner once, after they complete a course, what they thought of it and of CDE Academy,
 * and for a testimonial. Everything is optional. Skip, or Escape before anything is filled in,
 * records a skip so it doesn't come back; once they've started, Escape does nothing, so a stray
 * key press can't throw their words away.
 */
export function FeedbackPrompt({ enrolmentId, courseTitle }: { enrolmentId: string; courseTitle: string }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const { post, busy, error, setError } = useSubmit();
  const [courseRating, setCourseRating] = useState<number | null>(null);
  const [academyRating, setAcademyRating] = useState<number | null>(null);
  const [testimonial, setTestimonial] = useState("");
  const [typed, setTyped] = useState(false);
  const [show, setShow] = useState(false);
  const started = typed || courseRating !== null || academyRating !== null || testimonial.trim() !== "";

  useEffect(() => {
    if (sessionStorage.getItem(ASKED_THIS_SESSION)) return;
    sessionStorage.setItem(ASKED_THIS_SESSION, "1");
    setShow(true);
  }, []);

  useEffect(() => {
    const element = dialog.current;
    if (show && element && !element.open) element.showModal();
  }, [show]);

  async function send(body: Record<string, unknown>) {
    const reply = await post("/api/profile", { action: "feedback", enrolmentId, ...body });
    if (!reply) return;
    dialog.current?.close();
    router.refresh();
  }

  if (!show) return null;

  return (
    <Modal
      dialog={dialog}
      size="lg"
      labelledBy="feedback-title"
      describedBy="feedback-intro"
      dismiss={() => {
        if (busy) return;
        if (started) setError("You've started your feedback. Send it, or choose Skip to leave without sending.");
        else send({ skip: true });
      }}
    >
      <form
        className="grid gap-4 p-6"
        onInput={() => setTyped(true)}
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          send({
            courseRating,
            academyRating,
            courseComment: String(data.get("courseComment") ?? ""),
            academyComment: String(data.get("academyComment") ?? ""),
            testimonial,
            testimonialConsent: data.get("testimonialConsent") === "on",
          });
        }}
      >
        <div className="grid gap-1">
          <h2 id="feedback-title" className="text-xl font-semibold text-navy">
            Congratulations on finishing {courseTitle}
          </h2>
          <p id="feedback-intro" className="text-sm text-ink/75">
            Tell us how it went. Every question is optional: answer as many as you like, or skip. We only ask once for this course.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid content-start gap-2 rounded-xl border border-line p-3">
            <Stars name="courseRating" label="The course" value={courseRating} onChange={setCourseRating} />
            <div>
              <label htmlFor="feedback-course" className="text-sm font-normal">
                Comments about the course
              </label>
              <textarea id="feedback-course" name="courseComment" rows={2} maxLength={FEEDBACK_LIMITS.comment} placeholder="What worked well? What could be better?" />
            </div>
          </div>
          <div className="grid content-start gap-2 rounded-xl border border-line p-3">
            <Stars name="academyRating" label="CDE Academy" value={academyRating} onChange={setAcademyRating} />
            <div>
              <label htmlFor="feedback-academy" className="text-sm font-normal">
                Comments about CDE Academy
              </label>
              <textarea id="feedback-academy" name="academyComment" rows={2} maxLength={FEEDBACK_LIMITS.comment} placeholder="Signing up, the website, support…" />
            </div>
          </div>
        </div>

        <div className="grid gap-2 rounded-xl border border-line p-3">
          <label htmlFor="feedback-testimonial" className="m-0 text-sm font-semibold text-navy">
            A short testimonial <span className="font-normal text-ink/75">(a sentence or two for others thinking of taking the course)</span>
          </label>
          <textarea
            id="feedback-testimonial"
            name="testimonial"
            rows={2}
            maxLength={FEEDBACK_LIMITS.testimonial}
            value={testimonial}
            onChange={(event) => setTestimonial(event.target.value)}
          />
          <label className="m-0 flex items-start gap-2 text-sm font-normal">
            <input type="checkbox" name="testimonialConsent" className="mt-0.5 h-4 w-4" disabled={!testimonial.trim()} />
            <span>CDE Academy may publish my testimonial on its website with my name.</span>
          </label>
        </div>

        <p className="text-sm text-ink/75">
          We use your ratings and comments to improve our courses. Our team sees your ratings and comments without your name, and your testimonial with
          your name; it is only published if you tick the box above. See our{" "}
          <a href="/privacy" target="_blank" rel="noopener">
            Privacy notice<span className="sr-only"> (opens in a new tab)</span>
          </a>{" "}
          for how we use and keep your information.
        </p>

        <FormStatus error={error} />
        <div className="flex justify-end gap-2">
          <button type="button" className="secondary" disabled={busy} onClick={() => send({ skip: true })}>
            Skip
          </button>
          <button type="submit" disabled={busy} aria-busy={busy}>
            {busy ? "Sending…" : "Send feedback"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
