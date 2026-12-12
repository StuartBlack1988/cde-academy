"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

type Checkout = { url: string; fields: Record<string, string> };

async function readJson<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    return {} as T;
  }
}

export function PayButton({
  label,
  body,
  endpoint,
  variant = "primary",
}: {
  label: string;
  body: Record<string, unknown>;
  endpoint: string;
  variant?: "primary" | "secondary";
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  return (
    <div>
      <button
        type="button"
        className={variant === "secondary" ? "secondary" : ""}
        disabled={pending}
        aria-busy={pending}
        onClick={async () => {
          if (pending) return;
          setError("");
          setPending(true);
          try {
            const response = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            });
            const json = await readJson<Checkout & { error?: string }>(response);
            if (!response.ok || !json.url) throw new Error(json.error ?? "Payment could not start");
            const form = document.createElement("form");
            form.method = "post";
            form.action = json.url;
            Object.entries(json.fields).forEach(([name, value]) => {
              const input = document.createElement("input");
              input.type = "hidden";
              input.name = name;
              input.value = value;
              form.appendChild(input);
            });
            document.body.appendChild(form);
            form.submit();
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Payment could not start");
            setPending(false);
          }
        }}
      >
        {pending ? "Opening Payfast…" : label}
      </button>
      <div aria-live="polite" className="empty:hidden">
        {error ? <p className="field-error">{error}</p> : null}
      </div>
    </div>
  );
}

export function ActionForm({
  endpoint,
  body,
  label,
  pendingLabel = "Saving…",
  confirmText,
  children,
  danger,
  variant,
  compact,
  resetOnSuccess,
}: {
  endpoint: string;
  body: Record<string, unknown>;
  label: string;
  pendingLabel?: string;
  confirmText?: string;
  children?: React.ReactNode;
  danger?: boolean;
  variant?: "primary" | "secondary" | "danger";
  /** Render as a lone inline button (for row actions) instead of a stacked form. */
  compact?: boolean;
  /** Clear the fields after a successful submit (for "send another" forms like invites). */
  resetOnSuccess?: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const busy = sending || refreshing;
  const tone = variant ?? (danger ? "danger" : "primary");

  return (
    <form
      className={compact ? "inline-grid gap-1" : "grid gap-3"}
      aria-busy={busy}
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        if (confirmText && !window.confirm(confirmText)) return;
        setError("");
        setDone("");
        const element = event.currentTarget;
        const form = new FormData(element);
        const extra: Record<string, unknown> = {};
        form.forEach((value, key) => {
          extra[key] = value;
        });
        setSending(true);
        try {
          const response = await fetch(endpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...body, ...coerce(extra) }),
          });
          const json = await readJson<{ error?: string; message?: string }>(response);
          if (!response.ok) {
            setError(json.error ?? "That did not work. Please try again.");
            return;
          }
          setDone(json.message ?? "Saved");
          if (resetOnSuccess) element.reset();
          // Re-render the server data in place, so the confirmation stays on screen.
          startRefresh(() => router.refresh());
        } catch {
          setError("Could not reach the server. Check your connection and try again.");
        } finally {
          setSending(false);
        }
      }}
    >
      {children}
      <button
        className={[tone === "primary" ? "" : tone, compact ? "" : "justify-self-start"].join(" ").trim() || undefined}
        type="submit"
        disabled={busy}
      >
        {busy ? pendingLabel : label}
      </button>
      <div aria-live="polite" className="text-sm empty:hidden">
        {error ? <p className="field-error">{error}</p> : done ? <p className="font-medium text-emerald-800">{done}</p> : null}
      </div>
    </form>
  );
}

function coerce(values: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== "string") {
      next[key] = value;
      continue;
    }
    if (value === "true") next[key] = true;
    else if (value === "false") next[key] = false;
    else if (value !== "" && /^-?\d+$/.test(value) && !["email", "username", "name", "talentlmsCourseId", "clearingCode", "salesTaxType", "overview", "summary", "accreditation", "title", "identifier", "password", "organisationName"].includes(key)) {
      next[key] = Number(value);
    } else next[key] = value;
  }
  return next;
}
