"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";

type Result = { ok: boolean; message: string };

/** Posts one action to /api/profile, then refreshes the page so the server view shows the change. */
function useProfileAction() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [, startRefresh] = useTransition();

  async function run(body: Record<string, unknown>): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setResult(null);
    try {
      const response = await fetch("/api/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!response.ok) {
        setResult({ ok: false, message: json.error ?? "That did not work. Please try again." });
        return false;
      }
      setResult({ ok: true, message: json.message ?? "Saved." });
      startRefresh(() => router.refresh());
      return true;
    } catch {
      setResult({ ok: false, message: "Could not reach the server. Check your connection and try again." });
      return false;
    } finally {
      setBusy(false);
    }
  }

  return { busy, result, run, clear: () => setResult(null) };
}

function Feedback({ result }: { result: Result | null }) {
  return (
    <div aria-live="polite" className="empty:hidden">
      {result ? <p className={result.ok ? "font-medium text-emerald-800" : "field-error"}>{result.message}</p> : null}
    </div>
  );
}

function SaveButton({ busy, label = "Save changes", busyLabel = "Saving…" }: { busy: boolean; label?: string; busyLabel?: string }) {
  return (
    <button type="submit" disabled={busy} aria-busy={busy}>
      {busy ? busyLabel : label}
    </button>
  );
}

/** A labelled on/off switch, announced as a switch to screen readers. */
function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (next: boolean) => void; label: string; hint?: string }) {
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

// ---- Account ----

export function AccountForm({ name, username, email, pendingEmail, emailConfirmed }: { name: string; username: string; email: string; pendingEmail: string; emailConfirmed: boolean }) {
  const nameAction = useProfileAction();
  const emailAction = useProfileAction();
  const cancelAction = useProfileAction();
  const [editingEmail, setEditingEmail] = useState(false);

  return (
    <div className="grid gap-6">
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          await nameAction.run({ action: "name", name: String(new FormData(event.currentTarget).get("name") ?? "") });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="profile-name">Full name</label>
            <input id="profile-name" name="name" defaultValue={name} autoComplete="name" required minLength={2} maxLength={120} />
          </div>
          <div>
            <label htmlFor="profile-username">Username</label>
            <input id="profile-username" value={username} readOnly aria-describedby="profile-username-hint" className="bg-paper text-ink/75" />
            <p id="profile-username-hint" className="mt-1 text-sm text-ink/70">
              Your username can&apos;t be changed.
            </p>
          </div>
        </div>
        <Feedback result={nameAction.result} />
        <div>
          <SaveButton busy={nameAction.busy} label="Save name" />
        </div>
      </form>

      <div className="grid gap-3 border-t border-line pt-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold">Email address</p>
            <p className="break-all">
              {email}
              {emailConfirmed ? null : <span className="text-ink/70"> (not confirmed yet)</span>}
            </p>
          </div>
          {editingEmail ? null : (
            <button type="button" className="secondary" onClick={() => setEditingEmail(true)}>
              Change email
            </button>
          )}
        </div>
        {pendingEmail ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-50 px-3 py-2 text-sm text-amber-950">
            <span>
              Waiting for you to confirm <strong className="break-all">{pendingEmail}</strong>. Open the link we emailed there.
            </span>
            <button type="button" className="secondary px-3 py-1 text-sm" disabled={cancelAction.busy} onClick={() => cancelAction.run({ action: "email-cancel" })}>
              Cancel change
            </button>
          </div>
        ) : null}
        <Feedback result={cancelAction.result} />
        {editingEmail ? (
          <form
            className="grid gap-3"
            onSubmit={async (event) => {
              event.preventDefault();
              const ok = await emailAction.run({ action: "email", email: String(new FormData(event.currentTarget).get("email") ?? "") });
              if (ok) setEditingEmail(false);
            }}
          >
            <div className="max-w-md">
              <label htmlFor="profile-email">New email address</label>
              <input id="profile-email" name="email" type="email" autoComplete="email" required aria-describedby="profile-email-hint" />
              <p id="profile-email-hint" className="mt-1 text-sm text-ink/70">
                We&apos;ll email a link to the new address. Your email only changes once you open it.
              </p>
            </div>
            <div className="flex gap-2">
              <SaveButton busy={emailAction.busy} label="Send confirmation link" busyLabel="Sending…" />
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setEditingEmail(false);
                  emailAction.clear();
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : null}
        <Feedback result={emailAction.result} />
      </div>
    </div>
  );
}

// ---- Portals ----

type PortalRole = "admin" | "client" | "student";

const portalInfo: Record<PortalRole, { label: string; hint: string }> = {
  student: { label: "Student", hint: "Buy courses for yourself and take them in TalentLMS." },
  client: { label: "Organisation", hint: "Buy seats for your organisation, invite learners and follow their progress." },
  admin: { label: "Admin", hint: "Run this site: courses, orders, users and settings." },
};

export function PortalsManager({ roles, organisationName }: { roles: PortalRole[]; organisationName: string }) {
  const action = useProfileAction();
  const [adding, setAdding] = useState<PortalRole | null>(null);

  async function remove(role: PortalRole) {
    const warning =
      role === "client"
        ? `Leave ${organisationName || "your organisation"}? You will lose access to its seats and reports.`
        : "Remove the Student portal? Your course records are kept, and you can add it back at any time.";
    if (!window.confirm(warning)) return;
    await action.run({ action: "role-remove", role });
  }

  return (
    <div className="grid gap-4">
      <ul className="grid gap-3">
        {(["student", "client", "admin"] as PortalRole[]).map((role) => {
          const has = roles.includes(role);
          const info = portalInfo[role];
          return (
            <li key={role} className="rounded-xl border border-line p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-semibold text-navy">
                    {info.label}
                    {has ? (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-emerald-600/25 ring-inset">On your account</span>
                    ) : null}
                  </p>
                  <p className="text-sm text-ink/75">{info.hint}</p>
                </div>
                {role === "admin" ? (
                  <p className="text-sm text-ink/70">{has ? "Only another admin can remove this." : "Only an admin can give this."}</p>
                ) : has ? (
                  roles.length > 1 ? (
                    <button type="button" className="secondary" disabled={action.busy} onClick={() => remove(role)}>
                      Remove
                    </button>
                  ) : null
                ) : adding === role ? null : (
                  <button type="button" onClick={() => setAdding(role)}>
                    Add {info.label}
                  </button>
                )}
              </div>
              {adding === role ? <AddPortalForm role={role} onDone={() => setAdding(null)} action={action} /> : null}
            </li>
          );
        })}
      </ul>
      <Feedback result={action.result} />
    </div>
  );
}

function AddPortalForm({ role, onDone, action }: { role: PortalRole; onDone: () => void; action: ReturnType<typeof useProfileAction> }) {
  return (
    <form
      className="mt-4 grid gap-3 border-t border-line pt-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const ok = await action.run({
          action: "role-add",
          role,
          organisationName: role === "client" ? String(data.get("organisationName") ?? "") : undefined,
          billingEmail: role === "client" ? String(data.get("billingEmail") ?? "") : undefined,
        });
        if (ok) onDone();
      }}
    >
      {role === "client" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="add-org-name">Organisation name</label>
            <input id="add-org-name" name="organisationName" required maxLength={150} autoComplete="organization" />
          </div>
          <div>
            <label htmlFor="add-org-billing">
              Billing email <span className="font-normal text-ink/70">(optional)</span>
            </label>
            <input id="add-org-billing" name="billingEmail" type="email" aria-describedby="add-org-billing-hint" />
            <p id="add-org-billing-hint" className="mt-1 text-sm text-ink/70">
              Invoices go here. Leave it empty to receive them yourself.
            </p>
          </div>
        </div>
      ) : (
        <p className="text-sm">The Student portal is added to this account straight away. You keep using the same username and password.</p>
      )}
      <div className="flex gap-2">
        <SaveButton busy={action.busy} label={role === "client" ? "Create organisation" : "Add Student portal"} busyLabel="Adding…" />
        <button type="button" className="secondary" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

// ---- Admin ----

export function NotificationEmailForm({ email }: { email: string }) {
  const action = useProfileAction();
  return (
    <form
      className="grid gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        await action.run({ action: "notification-email", email: String(new FormData(event.currentTarget).get("email") ?? "") });
      }}
    >
      <div className="max-w-md">
        <label htmlFor="notification-email">System notification email</label>
        <input id="notification-email" name="email" type="email" defaultValue={email} placeholder="Every admin" aria-describedby="notification-email-hint" />
        <p id="notification-email-hint" className="mt-1 text-sm text-ink/70">
          Sync failures, missed runs and recoveries are sent here, for example a shared inbox. Leave it empty to email every admin.
        </p>
      </div>
      <Feedback result={action.result} />
      <div>
        <SaveButton busy={action.busy} />
      </div>
    </form>
  );
}

// ---- Organisation ----

export function OrganisationForm({ name, billingEmail, vatRegistered, vatNumber }: { name: string; billingEmail: string; vatRegistered: boolean; vatNumber: string }) {
  const action = useProfileAction();
  const [vat, setVat] = useState(vatRegistered);
  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        await action.run({
          action: "organisation",
          name: String(data.get("name") ?? ""),
          billingEmail: String(data.get("billingEmail") ?? ""),
          vatRegistered: vat,
          vatNumber: vat ? String(data.get("vatNumber") ?? "") : "",
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="org-name">Organisation name</label>
          <input id="org-name" name="name" defaultValue={name} required maxLength={150} autoComplete="organization" />
        </div>
        <div>
          <label htmlFor="org-billing">
            Billing email <span className="font-normal text-ink/70">(optional)</span>
          </label>
          <input id="org-billing" name="billingEmail" type="email" defaultValue={billingEmail} aria-describedby="org-billing-hint" />
          <p id="org-billing-hint" className="mt-1 text-sm text-ink/70">
            Invoices and receipts go here. Empty means they go to whoever pays.
          </p>
        </div>
      </div>
      <div className="grid gap-3 rounded-xl border border-line p-4">
        <Toggle checked={vat} onChange={setVat} label="VAT registered" hint="Turn this on if your organisation is registered for VAT." />
        {vat ? (
          <div className="max-w-xs">
            <label htmlFor="org-vat">
              VAT number <span className="font-normal text-ink/70">(optional)</span>
            </label>
            <input id="org-vat" name="vatNumber" defaultValue={vatNumber} maxLength={30} inputMode="numeric" autoComplete="off" aria-describedby="org-vat-hint" />
            <p id="org-vat-hint" className="mt-1 text-sm text-ink/70">
              Added to your invoices.
            </p>
          </div>
        ) : null}
      </div>
      <Feedback result={action.result} />
      <div>
        <SaveButton busy={action.busy} />
      </div>
    </form>
  );
}

export function OrganisationAdmins({ admins, selfId }: { admins: { id: string; name: string; email: string; emailConfirmed: boolean }[]; selfId: string }) {
  const action = useProfileAction();
  const [adding, setAdding] = useState(false);
  return (
    <div className="grid gap-3">
      <ul className="divide-y divide-line rounded-xl border border-line">
        {admins.map((person) => (
          <li key={person.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <p className="font-medium text-navy">
                {person.name}
                {person.id === selfId ? <span className="font-normal text-ink/70"> (you)</span> : null}
              </p>
              <p className="text-sm break-all text-ink/75">
                {person.email}
                {person.emailConfirmed ? null : " · invitation not accepted yet"}
              </p>
            </div>
            {person.id !== selfId && admins.length > 1 ? (
              <button
                type="button"
                className="secondary px-3 py-1 text-sm"
                disabled={action.busy}
                onClick={() => {
                  if (window.confirm(`Remove ${person.name} as an organisation admin?`)) action.run({ action: "org-admin-remove", userId: person.id });
                }}
              >
                Remove<span className="sr-only"> {person.name}</span>
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {adding ? (
        <form
          className="grid gap-3 rounded-xl border border-line p-4"
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const ok = await action.run({ action: "org-admin-invite", name: String(data.get("name") ?? ""), email: String(data.get("email") ?? "") });
            if (ok) setAdding(false);
          }}
        >
          <p className="font-semibold text-navy">Add an organisation admin</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="org-admin-name">Name</label>
              <input id="org-admin-name" name="name" required autoComplete="off" />
            </div>
            <div>
              <label htmlFor="org-admin-email">Email</label>
              <input id="org-admin-email" name="email" type="email" required autoComplete="off" />
            </div>
          </div>
          <p className="text-sm text-ink/75">They can buy seats, invite learners and see reports. New people get an email to set a password.</p>
          <div className="flex gap-2">
            <SaveButton busy={action.busy} label="Add admin" busyLabel="Adding…" />
            <button type="button" className="secondary" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div>
          <button type="button" className="secondary" onClick={() => setAdding(true)}>
            Add an admin
          </button>
        </div>
      )}
      <Feedback result={action.result} />
    </div>
  );
}

// ---- Student ----

export function RegistrationForm({ hpcsaNumber, nursingNumber }: { hpcsaNumber: string; nursingNumber: string }) {
  const action = useProfileAction();
  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        await action.run({
          action: "registration",
          hpcsaNumber: String(data.get("hpcsaNumber") ?? ""),
          nursingNumber: String(data.get("nursingNumber") ?? ""),
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="hpcsa-number">
            HPCSA registration number <span className="font-normal text-ink/70">(optional)</span>
          </label>
          <input id="hpcsa-number" name="hpcsaNumber" defaultValue={hpcsaNumber} maxLength={30} autoComplete="off" placeholder="e.g. MP 0123456" />
        </div>
        <div>
          <label htmlFor="nursing-number">
            Nursing (SANC) registration number <span className="font-normal text-ink/70">(optional)</span>
          </label>
          <input id="nursing-number" name="nursingNumber" defaultValue={nursingNumber} maxLength={30} autoComplete="off" />
        </div>
      </div>
      <p className="text-sm text-ink/70">Add whichever applies to you. They are stored encrypted.</p>
      <Feedback result={action.result} />
      <div>
        <SaveButton busy={action.busy} />
      </div>
    </form>
  );
}
