"use client";

import { useSubmit } from "@/lib/use-submit";
import { type ConfirmOptions, useConfirm } from "./confirm-dialog";
import { FormStatus } from "./ui";

type Checkout = { url: string; fields: Record<string, string> };

/** Sends the browser to Payfast with the signed form the server returned. */
export function goToPayfast(checkout: Checkout): void {
  const form = document.createElement("form");
  form.method = "post";
  form.action = checkout.url;
  Object.entries(checkout.fields).forEach(([name, value]) => {
    const input = document.createElement("input");
    input.type = "hidden";
    input.name = name;
    input.value = value;
    form.appendChild(input);
  });
  document.body.appendChild(form);
  form.submit();
}

export function PayButton({
  label,
  body,
  endpoint,
  variant = "primary",
  accessibleLabel,
}: {
  label: string;
  body: Record<string, unknown>;
  endpoint: string;
  variant?: "primary" | "secondary";
  /** A fuller name for screen readers, where the visible label repeats (one per table row). */
  accessibleLabel?: string;
}) {
  const { post, busy, error } = useSubmit();

  return (
    <div>
      <button
        type="button"
        className={variant === "secondary" ? "secondary" : ""}
        disabled={busy}
        aria-busy={busy}
        aria-label={busy ? undefined : accessibleLabel}
        onClick={async () => {
          // Stays busy on success: the browser is about to leave for Payfast.
          const checkout = await post<Checkout>(endpoint, body, { leaving: true });
          if (checkout) goToPayfast(checkout);
        }}
      >
        {busy ? "Opening Payfast…" : label}
      </button>
      <FormStatus error={error} />
    </div>
  );
}

export function ActionForm({
  endpoint,
  body,
  label,
  accessibleLabel,
  pendingLabel = "Saving…",
  confirm: confirmOptions,
  children,
  danger,
  variant,
  compact,
  resetOnSuccess,
}: {
  endpoint: string;
  body: Record<string, unknown>;
  label: string;
  /** A fuller name for screen readers, where the visible label repeats ("Resend" in every row). */
  accessibleLabel?: string;
  pendingLabel?: string;
  /** Ask first, in the shared confirm dialog. */
  confirm?: ConfirmOptions;
  children?: React.ReactNode;
  danger?: boolean;
  variant?: "primary" | "secondary" | "danger";
  /** Render as a lone inline button (for row actions) instead of a stacked form. */
  compact?: boolean;
  /** Clear the fields after a successful submit (for "send another" forms like invites). */
  resetOnSuccess?: boolean;
}) {
  const { post, busy, error, message, setMessage } = useSubmit();
  const { confirm, dialog } = useConfirm();
  const tone = variant ?? (danger ? "danger" : "primary");

  return (
    <form
      className={compact ? "inline-grid gap-1" : "grid gap-3"}
      aria-busy={busy}
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        const element = event.currentTarget;
        if (confirmOptions && !(await confirm(confirmOptions))) return;
        const extra: Record<string, unknown> = {};
        new FormData(element).forEach((value, key) => {
          extra[key] = value;
        });
        // Re-render the server data in place, so the confirmation stays on screen.
        const reply = await post(endpoint, { ...body, ...coerce(extra) }, { refresh: true });
        if (!reply) return;
        if (!reply.message) setMessage("Saved.");
        if (resetOnSuccess) element.reset();
      }}
    >
      {children}
      <button
        className={[tone === "primary" ? "" : tone, compact ? "" : "justify-self-start"].join(" ").trim() || undefined}
        type="submit"
        disabled={busy}
        aria-label={busy ? undefined : accessibleLabel}
      >
        {busy ? pendingLabel : label}
      </button>
      <FormStatus error={error} message={message} className="text-sm" />
      {dialog}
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
