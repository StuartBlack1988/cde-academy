// Shared presentational pieces so every page carries the landing page's look.

import { useId } from "react";
import { CONTACT_EMAIL } from "@/lib/legal";
import { AlertIcon, CheckIcon, InfoIcon } from "./icons";

export function SectionIntro({
  eyebrow,
  id,
  title,
  lead,
  as: Heading = "h2",
}: {
  eyebrow?: string;
  id?: string;
  title: string;
  lead?: React.ReactNode;
  as?: "h1" | "h2";
}) {
  return (
    <div className="max-w-2xl">
      {eyebrow ? <p className="text-sm font-semibold uppercase tracking-wider text-blue">{eyebrow}</p> : null}
      <Heading id={id} className="mt-2 text-3xl font-semibold tracking-tight text-navy">
        {title}
      </Heading>
      {lead ? <p className="mt-3 text-lg text-ink/85">{lead}</p> : null}
    </div>
  );
}

/** Gradient title band used at the top of simple public pages (legal, 404). */
export function PageHero({ eyebrow, title, lead }: { eyebrow?: string; title: string; lead?: React.ReactNode }) {
  return (
    <section className="hero-bg on-dark relative overflow-hidden text-white">
      <div aria-hidden="true" className="dot-grid absolute inset-0" />
      <div className="relative mx-auto max-w-6xl px-4 py-12 md:py-16">
        {eyebrow ? <p className="text-sm font-semibold uppercase tracking-wider text-white/85">{eyebrow}</p> : null}
        <h1 className="mt-2 max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        {lead ? <p className="mt-3 max-w-2xl text-lg text-white/90">{lead}</p> : null}
      </div>
    </section>
  );
}

export function Chip({ children }: { children: React.ReactNode }) {
  return <span className="inline-block rounded-full bg-mist px-3 py-1 text-sm font-medium text-navy">{children}</span>;
}

type Tone = "success" | "warning" | "danger" | "info" | "neutral";

const toneClasses: Record<Tone, string> = {
  success: "bg-emerald-50 text-emerald-800 ring-emerald-600/25",
  warning: "bg-amber-50 text-amber-900 ring-amber-600/30",
  danger: "bg-red-50 text-red-800 ring-red-600/25",
  info: "bg-mist text-navy ring-navy/20",
  neutral: "bg-slate-100 text-slate-700 ring-slate-500/20",
};

const dotClasses: Record<Tone, string> = {
  success: "bg-emerald-600",
  warning: "bg-amber-500",
  danger: "bg-red-600",
  info: "bg-blue",
  neutral: "bg-slate-400",
};

// Every status the database can hold (see the enums in 001_init.sql), in plain words.
const statuses: Record<string, { label: string; tone: Tone }> = {
  pending: { label: "Pending", tone: "warning" },
  paid: { label: "Paid", tone: "success" },
  failed: { label: "Failed", tone: "danger" },
  complete: { label: "Complete", tone: "success" },
  invited: { label: "Invited", tone: "info" },
  accepted: { label: "Accepted", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
  lapsed: { label: "Lapsed", tone: "neutral" },
  open: { label: "Open", tone: "success" },
  revoked: { label: "Access ended", tone: "neutral" },
  time_ended: { label: "Time ended", tone: "warning" },
  completed: { label: "Course completed", tone: "success" },
  refunded: { label: "Refunded", tone: "neutral" },
  requested: { label: "Requested", tone: "warning" },
  processing: { label: "Processing", tone: "info" },
  processed: { label: "Processed", tone: "success" },
  declined: { label: "Declined", tone: "neutral" },
  // CRUD runs (crud_runs.status)
  running: { label: "Running", tone: "info" },
  success: { label: "Success", tone: "success" },
  partial: { label: "Partial", tone: "warning" },
  missed: { label: "Missed", tone: "danger" },
};

export function humanise(value: string): string {
  const text = value.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function Badge({ tone = "neutral", children }: { tone?: Tone; children: React.ReactNode }) {
  return (
    <span
      data-badge
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-sm font-medium ring-1 ring-inset ${toneClasses[tone]}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dotClasses[tone]}`} />
      {children}
    </span>
  );
}

/** A labelled badge for any status value; `prefix` adds context for screen readers and sighted users alike. */
export function StatusBadge({ status, prefix }: { status: string; prefix?: string }) {
  const known = statuses[status] ?? { label: humanise(status), tone: "neutral" as Tone };
  return (
    <Badge tone={known.tone}>
      {prefix ? <span className="sr-only">{prefix}: </span> : null}
      {known.label}
    </Badge>
  );
}

/** Lets wide tables scroll sideways on small screens instead of breaking the layout. */
export function TableWrap({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}

const noticeStyles: Record<"info" | "success" | "error", { box: string; icon: React.ReactNode }> = {
  info: { box: "border-navy/20 bg-mist text-navy", icon: <InfoIcon className="h-5 w-5 shrink-0" /> },
  success: { box: "border-emerald-600/25 bg-emerald-50 text-emerald-900", icon: <CheckIcon className="h-5 w-5 shrink-0" /> },
  error: { box: "border-red-600/25 bg-red-50 text-red-900", icon: <AlertIcon className="h-5 w-5 shrink-0" /> },
};

export function Notice({ tone = "info", children }: { tone?: "info" | "success" | "error"; children: React.ReactNode }) {
  const style = noticeStyles[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex items-start gap-3 rounded-xl border px-4 py-3 ${style.box}`}>
      <span className="mt-0.5">{style.icon}</span>
      <div>{children}</div>
    </div>
  );
}

/**
 * The message area under a form: the error (announced at once) or the success message, in one
 * live region that takes no space when empty. Pair with useSubmit (lib/use-submit.ts).
 */
export function FormStatus({ error, message, errorId, className = "" }: { error?: string; message?: string; errorId?: string; className?: string }) {
  return (
    <div aria-live="polite" className={`empty:hidden ${className}`.trim()}>
      {error ? (
        <p id={errorId} className="field-error" role="alert">
          {error}
        </p>
      ) : message ? (
        <p className="font-medium text-emerald-800" role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}

export function initials(name: string) {
  const parts = name.replace(/^Dr\.?\s+/i, "").split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

/** Placeholder shown while a portal's data loads (used by the portals' loading.tsx). */
export function PortalSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">Loading {label}…</span>
      <div aria-hidden="true" className="hero-bg relative overflow-hidden">
        <div className="dot-grid absolute inset-0" />
        <div className="relative mx-auto max-w-6xl px-4 pb-10 pt-6">
          <div className="h-8 w-40 rounded-lg bg-white/15" />
          <div className="mt-10 h-4 w-28 rounded bg-white/15" />
          <div className="mt-3 h-8 w-64 rounded-lg bg-white/20" />
        </div>
      </div>
      <div aria-hidden="true" className="mx-auto grid max-w-6xl animate-pulse gap-4 px-4 py-8">
        {[0, 1, 2].map((row) => (
          <div key={row} className="card grid gap-3">
            <div className="h-5 w-1/3 rounded bg-mist" />
            <div className="h-4 w-2/3 rounded bg-mist" />
            <div className="h-4 w-1/2 rounded bg-mist" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Pick one of a few options inside a form, shown as joined pills. They are real radio buttons in a
 * fieldset, so arrow keys move between them and screen readers announce "1 of 2". Use links with
 * aria-current to move between pages, and aria-pressed only for an on/off toggle.
 */
export function Segmented<T extends string>({
  legend,
  name,
  value,
  options,
  onChange,
  showLegend = false,
}: {
  legend: string;
  name: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  showLegend?: boolean;
}) {
  return (
    <fieldset className="grid gap-1.5">
      <legend className={showLegend ? "mb-1 text-sm font-semibold" : "sr-only"}>{legend}</legend>
      <div className="inline-flex w-fit flex-wrap gap-1 rounded-full border border-line bg-white p-1">
        {options.map((option) => (
          <label
            key={option.value}
            className="m-0 cursor-pointer rounded-full px-4 py-1.5 text-sm font-semibold text-navy hover:bg-mist has-[:checked]:bg-navy has-[:checked]:text-white has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-blue"
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
              className="sr-only"
            />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The contact address as a mailto link, so it can be tapped on a phone. */
export function ContactEmail() {
  return <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;
}

/** A labelled on/off switch, announced as a switch to screen readers. */
export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <span>
        <span id={`${id}-label`} className="block text-sm font-semibold">
          {label}
        </span>
        {hint ? <span className="block text-sm text-ink/70">{hint}</span> : null}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-7 w-12 shrink-0 rounded-full p-0 transition-colors ${checked ? "bg-navy" : "bg-ink/25 hover:bg-ink/35"}`}
      >
        <span className="sr-only">{checked ? "Yes" : "No"}</span>
        <span
          aria-hidden="true"
          className={`absolute top-1 left-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? "translate-x-5" : ""}`}
        />
      </button>
    </div>
  );
}
