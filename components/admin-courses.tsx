"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Badge, TableWrap } from "./ui";

export type AdminCourse = {
  id: string;
  slug: string;
  title: string;
  summary: string;
  landing: { overview?: string; accreditation?: string; modules?: unknown[]; testimonials?: unknown[] };
  individual_price_cents: number;
  seat_price_cents: number;
  extension_price_cents: number;
  access_months: number;
  additional_months: number;
  refund_admin_fee_cents: number;
  cpd_points: number;
  talentlms_course_id: string;
  published: boolean;
};

// The form keeps every value as the text in its input; prices are typed in rands.
type Draft = {
  title: string;
  slug: string;
  summary: string;
  overview: string;
  accreditation: string;
  individualPrice: string;
  seatPrice: string;
  extensionPrice: string;
  accessMonths: string;
  additionalMonths: string;
  refundAdminFee: string;
  cpdPoints: string;
  talentlmsCourseId: string;
  published: boolean;
};

const emptyDraft: Draft = {
  title: "",
  slug: "",
  summary: "",
  overview: "",
  accreditation: "",
  individualPrice: "",
  seatPrice: "",
  extensionPrice: "",
  accessMonths: "12",
  additionalMonths: "1",
  refundAdminFee: "0.00",
  cpdPoints: "0",
  talentlmsCourseId: "",
  published: false,
};

function toDraft(course: AdminCourse): Draft {
  return {
    title: course.title,
    slug: course.slug,
    summary: course.summary,
    overview: course.landing?.overview ?? "",
    accreditation: course.landing?.accreditation ?? "",
    individualPrice: centsToRands(course.individual_price_cents),
    seatPrice: centsToRands(course.seat_price_cents),
    extensionPrice: centsToRands(course.extension_price_cents),
    accessMonths: String(course.access_months),
    additionalMonths: String(course.additional_months ?? 1),
    refundAdminFee: centsToRands(course.refund_admin_fee_cents ?? 0),
    cpdPoints: String(course.cpd_points),
    talentlmsCourseId: course.talentlms_course_id,
    published: course.published,
  };
}

function centsToRands(cents: number): string {
  return (cents / 100).toFixed(2);
}

function rands(cents: number): string {
  return `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}

type Errors = Partial<Record<keyof Draft, string>>;

/** Checks the draft and converts it into the API's shape, or returns the problems to show beside each field. */
function validate(draft: Draft): { errors: Errors; course?: Record<string, unknown> } {
  const errors: Errors = {};
  const money = (key: keyof Draft, label: string) => {
    const text = String(draft[key]).trim().replace(/\s|,/g, "").replace(/^R/i, "");
    if (!/^\d+(\.\d{1,2})?$/.test(text)) {
      errors[key] = `Enter the ${label} in rands, like 1500 or 1500.50`;
      return 0;
    }
    return Math.round(Number(text) * 100);
  };
  const whole = (key: keyof Draft, label: string, min: number, max: number) => {
    const text = String(draft[key]).trim();
    const value = Number(text);
    if (!/^\d+$/.test(text) || value < min || value > max) {
      errors[key] = `${label} must be a whole number from ${min} to ${max}`;
      return 0;
    }
    return value;
  };
  if (!draft.title.trim()) errors.title = "Add a title";
  const slug = draft.slug.trim();
  if (!slug) errors.slug = "Add a web address";
  else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) errors.slug = "Use lowercase letters, numbers and single hyphens only";
  const course = {
    title: draft.title.trim(),
    slug,
    summary: draft.summary.trim(),
    overview: draft.overview.trim(),
    accreditation: draft.accreditation.trim(),
    individualPriceCents: money("individualPrice", "individual price"),
    seatPriceCents: money("seatPrice", "seat price"),
    extensionPriceCents: money("extensionPrice", "extension price"),
    accessMonths: whole("accessMonths", "Access months", 1, 120),
    additionalMonths: whole("additionalMonths", "Additional months", 1, 24),
    refundAdminFeeCents: money("refundAdminFee", "refund admin fee"),
    cpdPoints: whole("cpdPoints", "CPD points", 0, 1000),
    talentlmsCourseId: draft.talentlmsCourseId.trim(),
    published: draft.published,
  };
  return Object.keys(errors).length ? { errors } : { errors, course };
}

export function CoursesPanel({ courses }: { courses: AdminCourse[] }) {
  // null: closed; "new": adding; otherwise the course being edited.
  const [editing, setEditing] = useState<AdminCourse | "new" | null>(null);
  const [status, setStatus] = useState("");

  return (
    <section className="card grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-navy">Courses</h2>
          <p className="text-sm text-ink/75">Drafts are hidden from the public site. Use Edit to change a course.</p>
        </div>
        <button type="button" onClick={() => { setStatus(""); setEditing("new"); }}>
          Add course
        </button>
      </div>
      <div aria-live="polite" className="empty:hidden">
        {status ? <p className="font-medium text-emerald-800">{status}</p> : null}
      </div>
      {courses.length === 0 ? (
        <p>No courses yet. Add your first one.</p>
      ) : (
        <TableWrap label="Courses">
          <table>
            <thead>
              <tr>
                <th>Course</th>
                <th>Status</th>
                <th className="num">Individual</th>
                <th className="num">Seat</th>
                <th className="num">Extension / month</th>
                <th className="num">Access</th>
                <th className="num">Refund fee</th>
                <th>TalentLMS</th>
                <th><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {courses.map((course) => (
                <tr key={course.id}>
                  <td>
                    <div className="font-semibold text-navy">{course.title}</div>
                    <div className="font-mono text-xs text-ink/70">/courses/{course.slug}</div>
                  </td>
                  <td>{course.published ? <Badge tone="success">Published</Badge> : <Badge tone="neutral">Draft</Badge>}</td>
                  <td className="num">{rands(course.individual_price_cents)}</td>
                  <td className="num">{rands(course.seat_price_cents)}</td>
                  <td className="num">{rands(course.extension_price_cents)}</td>
                  <td className="num whitespace-nowrap">{course.access_months} mo</td>
                  <td className="num whitespace-nowrap">R{centsToRands(course.refund_admin_fee_cents ?? 0)}</td>
                  <td>{course.talentlms_course_id ? <span className="font-mono text-sm">{course.talentlms_course_id}</span> : <Badge tone="warning">Not linked</Badge>}</td>
                  <td className="text-right">
                    <button
                      type="button"
                      className="secondary px-4 py-1.5 text-sm"
                      aria-label={`Edit ${course.title}`}
                      onClick={() => { setStatus(""); setEditing(course); }}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {editing ? (
        <CourseDialog
          key={editing === "new" ? "new" : editing.id}
          course={editing === "new" ? null : editing}
          onClose={(message) => {
            setEditing(null);
            if (message) setStatus(message);
          }}
        />
      ) : null}
    </section>
  );
}

function CourseDialog({ course, onClose }: { course: AdminCourse | null; onClose: (message?: string) => void }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Draft>(course ? toDraft(course) : emptyDraft);
  // A new course's slug follows its title until the admin types a slug of their own.
  const [slugTouched, setSlugTouched] = useState(Boolean(course));
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = saving || refreshing;
  const isNew = !course;
  const dirty = JSON.stringify(draft) !== JSON.stringify(course ? toDraft(course) : emptyDraft);

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  function requestClose() {
    if (busy) return;
    if (dirty && !window.confirm("Discard your changes to this course?")) return;
    onClose();
  }

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => {
      const next = { ...current, [key]: value };
      if (key === "title" && !slugTouched) next.slug = slugify(String(value));
      return next;
    });
    if (errors[key]) setErrors((current) => ({ ...current, [key]: undefined }));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    const result = validate(draft);
    setErrors(result.errors);
    if (!result.course) {
      const first = Object.keys(result.errors)[0];
      if (first) document.getElementById(`course-${first}`)?.focus();
      return;
    }
    setSaving(true);
    try {
      const response = await fetch("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isNew ? { action: "course-create", course: result.course } : { action: "course", id: course.id, course: result.course }),
      });
      const json = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "That did not work. Please try again.");
        return;
      }
      const message = isNew ? `Added “${result.course.title}”.` : `Saved “${result.course.title}”.`;
      startRefresh(() => {
        router.refresh();
        onClose(message);
      });
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  const field = (key: keyof Draft) => ({
    id: `course-${key}`,
    "aria-invalid": errors[key] ? true : undefined,
    "aria-describedby": errors[key] ? `course-${key}-error` : undefined,
  });
  const fieldError = (key: keyof Draft) =>
    errors[key] ? <p id={`course-${key}-error`} className="field-error mt-1 text-sm">{errors[key]}</p> : null;

  return (
    <dialog
      ref={dialog}
      aria-labelledby="course-dialog-title"
      className="m-auto w-[min(48rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-hidden rounded-2xl border border-line bg-white p-0 text-ink shadow-2xl backdrop:bg-deep/60"
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      // Browsers may close the dialog without a cancel event (e.g. repeated Escape); keep our state in step.
      onClose={() => {
        if (!dialog.current?.open) onClose();
      }}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <form onSubmit={submit} noValidate className="flex max-h-[calc(100dvh-2rem)] flex-col" aria-busy={busy}>
        <header className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div>
            <h2 id="course-dialog-title" className="text-xl font-semibold text-navy">{isNew ? "Add a course" : "Edit course"}</h2>
            {course ? <p className="text-sm text-ink/75">{course.title}</p> : null}
          </div>
          <button type="button" className="secondary px-3 py-1 text-sm" onClick={requestClose} aria-label="Close">
            Close
          </button>
        </header>

        <div className="grid gap-6 overflow-y-auto px-6 py-5">
          <fieldset className="grid gap-4">
            <legend className="mb-2 text-sm font-semibold uppercase tracking-wide text-navy/80">Basics</legend>
            <div>
              <label htmlFor="course-title">Title</label>
              <input {...field("title")} value={draft.title} onChange={(e) => set("title", e.target.value)} autoComplete="off" />
              {fieldError("title")}
            </div>
            <div>
              <label htmlFor="course-slug">Web address</label>
              <div className="flex items-center gap-1">
                <span className="font-mono text-sm text-ink/70">/courses/</span>
                <input
                  {...field("slug")}
                  className="font-mono"
                  value={draft.slug}
                  onChange={(e) => { setSlugTouched(true); set("slug", e.target.value.toLowerCase()); }}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              {fieldError("slug")}
              {!isNew && draft.slug !== course.slug ? (
                <p className="mt-1 text-sm text-amber-900">Changing this breaks links people already have to the course page.</p>
              ) : null}
            </div>
            <div>
              <label htmlFor="course-summary">Summary</label>
              <textarea {...field("summary")} rows={2} value={draft.summary} onChange={(e) => set("summary", e.target.value)} />
              <p className="mt-1 text-sm text-ink/70">One or two sentences, shown on course cards and at the top of the course page.</p>
            </div>
          </fieldset>

          <fieldset className="grid gap-4">
            <legend className="mb-2 text-sm font-semibold uppercase tracking-wide text-navy/80">Course page</legend>
            <div>
              <label htmlFor="course-overview">Overview</label>
              <textarea {...field("overview")} rows={4} value={draft.overview} onChange={(e) => set("overview", e.target.value)} />
            </div>
            <div>
              <label htmlFor="course-accreditation">Accreditation</label>
              <textarea {...field("accreditation")} rows={2} value={draft.accreditation} onChange={(e) => set("accreditation", e.target.value)} />
            </div>
          </fieldset>

          <fieldset className="grid gap-4 sm:grid-cols-3">
            <legend className="mb-2 text-sm font-semibold uppercase tracking-wide text-navy/80">Prices (rands)</legend>
            {([
              ["individualPrice", "Individual"],
              ["seatPrice", "Per seat"],
              ["extensionPrice", "Extension per month"],
            ] as const).map(([key, label]) => (
              <div key={key}>
                <label htmlFor={`course-${key}`}>{label}</label>
                <div className="flex items-center gap-1">
                  <span aria-hidden="true" className="text-ink/70">R</span>
                  <input {...field(key)} inputMode="decimal" value={draft[key]} onChange={(e) => set(key, e.target.value)} />
                </div>
                {fieldError(key)}
              </div>
            ))}
          </fieldset>

          <fieldset className="grid gap-4 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold uppercase tracking-wide text-navy/80">Access and refunds</legend>
            <div>
              <label htmlFor="course-accessMonths">Access months</label>
              <input {...field("accessMonths")} inputMode="numeric" value={draft.accessMonths} onChange={(e) => set("accessMonths", e.target.value)} />
              {fieldError("accessMonths")}
            </div>
            <div>
              <label htmlFor="course-additionalMonths">Additional months</label>
              <input
                {...field("additionalMonths")}
                inputMode="numeric"
                value={draft.additionalMonths}
                onChange={(e) => set("additionalMonths", e.target.value)}
                aria-describedby={`course-additionalMonths-hint${errors.additionalMonths ? " course-additionalMonths-error" : ""}`}
              />
              <p id="course-additionalMonths-hint" className="mt-1 text-sm text-ink/70">
                Months an admin&apos;s free extension adds, and the length picked first when someone buys an extension.
              </p>
              {fieldError("additionalMonths")}
            </div>
            <div>
              <label htmlFor="course-refundAdminFee">Refund admin fee (R)</label>
              <input
                {...field("refundAdminFee")}
                inputMode="decimal"
                value={draft.refundAdminFee}
                onChange={(e) => set("refundAdminFee", e.target.value)}
                aria-describedby={`course-refundAdminFee-hint${errors.refundAdminFee ? " course-refundAdminFee-error" : ""}`}
              />
              <p id="course-refundAdminFee-hint" className="mt-1 text-sm text-ink/70">
                Never refunded. A refund is what the student paid, less this fee and the extension price for each month (or part month) since they first opened the course.
              </p>
              {fieldError("refundAdminFee")}
            </div>
            <div>
              <label htmlFor="course-cpdPoints">CPD points</label>
              <input {...field("cpdPoints")} inputMode="numeric" value={draft.cpdPoints} onChange={(e) => set("cpdPoints", e.target.value)} />
              {fieldError("cpdPoints")}
            </div>
          </fieldset>

          <fieldset className="grid gap-4">
            <legend className="mb-2 text-sm font-semibold uppercase tracking-wide text-navy/80">Delivery</legend>
            <div>
              <label htmlFor="course-talentlmsCourseId">TalentLMS course id</label>
              <input {...field("talentlmsCourseId")} className="font-mono" value={draft.talentlmsCourseId} onChange={(e) => set("talentlmsCourseId", e.target.value)} autoComplete="off" />
              <p className="mt-1 text-sm text-ink/70">Learners are enrolled into this TalentLMS course after they pay. Leave empty until it exists.</p>
            </div>
            <label className="flex items-center gap-3 font-semibold" htmlFor="course-published">
              <input id="course-published" type="checkbox" className="h-5 w-5" checked={draft.published} onChange={(e) => set("published", e.target.checked)} />
              Published on the public site
            </label>
            {draft.published && !draft.talentlmsCourseId.trim() ? (
              <p className="text-sm text-amber-900">This course is published without a TalentLMS course id, so buyers can pay but cannot be enrolled.</p>
            ) : null}
          </fieldset>
        </div>

        <footer className="grid gap-2 border-t border-line px-6 py-4">
          <div aria-live="assertive" className="empty:hidden">
            {error ? <p className="field-error">{error}</p> : null}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="secondary" onClick={requestClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" disabled={busy}>
              {busy ? "Saving…" : isNew ? "Add course" : "Save changes"}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
