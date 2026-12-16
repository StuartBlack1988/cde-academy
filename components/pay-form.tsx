"use client";

import Link from "next/link";
import { useState } from "react";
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

/** What to put in the cart: the course (by slug or id), and the line's own details. */
/** A line for a course: an enrolment, seats, or an extension of access or of a seat hold. */
export type CourseLineRequest = ({ courseSlug: string } | { courseId: string }) & {
  lineType: "enrolment" | "seats" | "individual_extension" | "org_extension" | "hold_extension";
  quantity?: number;
  months?: number;
  enrolmentIds?: string[];
  holdAction?: "extend" | "reinstate";
};

export type CartLineRequest = CourseLineRequest | { lineType: "download"; productId: string };

/** Puts a line in the cart, then offers the way there. Paying happens on /cart. */
export function AddToCartButton({
  line,
  label = "Add to cart",
  variant = "primary",
  accessibleLabel,
  className,
}: {
  line: CartLineRequest;
  label?: string;
  variant?: "primary" | "secondary";
  /** A fuller name for screen readers, where the visible label repeats (one per table row). */
  accessibleLabel?: string;
  className?: string;
}) {
  const { post, busy, error } = useSubmit();
  const [added, setAdded] = useState(false);
  return (
    <div className={`grid gap-1 ${className ?? ""}`}>
      <button
        type="button"
        className={variant === "secondary" ? "secondary" : ""}
        disabled={busy}
        aria-busy={busy}
        aria-label={busy ? undefined : accessibleLabel}
        onClick={async () => {
          // Refreshes the page so the header's cart count moves on.
          if (await post("/api/cart", { action: "add", ...line }, { refresh: true })) setAdded(true);
        }}
      >
        {busy ? "Adding…" : label}
      </button>
      {added ? (
        <p role="status" className="text-sm">
          Added to your cart. <Link href="/cart">Go to cart</Link>
        </p>
      ) : null}
      <FormStatus error={error} className="text-sm" />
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
