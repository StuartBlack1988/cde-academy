"use client";

import { useState } from "react";

type Checkout = { url: string; fields: Record<string, string> };

export function PayButton({
  label,
  body,
  endpoint,
}: {
  label: string;
  body: Record<string, unknown>;
  endpoint: string;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  return (
    <div>
      <button
        type="button"
        disabled={pending}
        onClick={async () => {
          setError("");
          setPending(true);
          try {
            const response = await fetch(endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            });
            const json = (await response.json()) as Checkout & { error?: string };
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
      {error ? <p className="field-error">{error}</p> : null}
    </div>
  );
}

export function ActionForm({
  endpoint,
  body,
  label,
  confirmText,
  children,
  danger,
}: {
  endpoint: string;
  body: Record<string, unknown>;
  label: string;
  confirmText?: string;
  children?: React.ReactNode;
  danger?: boolean;
}) {
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  return (
    <form
      className="grid gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (confirmText && !window.confirm(confirmText)) return;
        setError("");
        setDone("");
        const form = new FormData(event.currentTarget);
        const extra: Record<string, unknown> = {};
        form.forEach((value, key) => {
          extra[key] = value;
        });
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...body, ...coerce(extra) }),
        });
        const json = (await response.json()) as { error?: string; message?: string };
        if (!response.ok) {
          setError(json.error ?? "That did not work");
          return;
        }
        setDone(json.message ?? "Saved");
        window.location.reload();
      }}
    >
      {children}
      <button className={danger ? "danger" : ""} type="submit">
        {label}
      </button>
      {error ? <p className="field-error">{error}</p> : null}
      {done ? <p>{done}</p> : null}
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
