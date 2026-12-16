"use client";

import { useId, useRef, useState } from "react";
import { DEFAULT_NEW_ADMIN_PERMISSIONS, ORG_PERMISSIONS, orgPermissionInfo, type OrgPermission } from "@/lib/org-permissions";
import type { DeletionCheck } from "@/lib/profile";
import { useSubmit } from "@/lib/use-submit";
import { Modal } from "./modal";
import { FormStatus, Segmented, TableWrap, Toggle } from "./ui";
import { useConfirm } from "./confirm-dialog";

type Result = { ok: boolean; message: string };

/** Posts one action to /api/profile, then refreshes the page so the server view shows the change. */
function useProfileAction() {
  const { post, busy, error, message, setMessage, clear } = useSubmit();

  async function run(body: Record<string, unknown>): Promise<boolean> {
    const reply = await post("/api/profile", body, { refresh: true });
    if (!reply) return false;
    if (!reply.message) setMessage("Saved.");
    return true;
  }

  const result: Result | null = error ? { ok: false, message: error } : message ? { ok: true, message } : null;
  return { busy, result, run, clear };
}

function Feedback({ result }: { result: Result | null }) {
  return <FormStatus error={result && !result.ok ? result.message : undefined} message={result?.ok ? result.message : undefined} />;
}

function SaveButton({ busy, label = "Save changes", busyLabel = "Saving…" }: { busy: boolean; label?: string; busyLabel?: string }) {
  return (
    <button type="submit" disabled={busy} aria-busy={busy}>
      {busy ? busyLabel : label}
    </button>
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
  const { confirm, dialog } = useConfirm();
  const [adding, setAdding] = useState<PortalRole | null>(null);

  async function remove(role: PortalRole) {
    const ok = await confirm(
      role === "client"
        ? { title: `Leave ${organisationName || "your organisation"}?`, body: "You will lose access to its seats and reports.", confirmLabel: "Leave organisation", destructive: true }
        : { title: "Remove the Student portal?", body: "Your course records are kept, and you can add it back at any time.", confirmLabel: "Remove Student portal" },
    );
    if (!ok) return;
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
      {dialog}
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

type Candidate = { id: string; name: string; email: string; username: string };

/** The site's admins, plus two ways to add one: pick an existing user, or invite a new email address. */
export function PlatformAdmins({
  admins,
  candidates,
  selfId,
}: {
  admins: { id: string; name: string; email: string; emailConfirmed: boolean }[];
  candidates: Candidate[];
  selfId: string;
}) {
  const action = useProfileAction();
  const [mode, setMode] = useState<"existing" | "invite">("existing");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Candidate | null>(null);
  const term = search.trim().toLowerCase();
  const matches = term
    ? candidates.filter((person) => `${person.name} ${person.email} ${person.username}`.toLowerCase().includes(term)).slice(0, 8)
    : [];

  return (
    <div className="grid gap-4">
      <ul className="divide-y divide-line rounded-xl border border-line">
        {admins.map((person) => (
          <li key={person.id} className="px-4 py-2.5">
            <span className="block font-medium text-navy">
              {person.name}
              {person.id === selfId ? <span className="font-normal text-ink/70"> (you)</span> : null}
            </span>
            <span className="block text-sm [overflow-wrap:anywhere] text-ink/75">
              {person.email}
              {person.emailConfirmed ? null : " · invitation not accepted yet"}
            </span>
          </li>
        ))}
      </ul>

      <div className="grid gap-3 rounded-xl border border-line p-4">
        <p className="font-semibold text-navy">Add an admin</p>
        <Segmented
          legend="How to add the admin"
          name="admin-add-mode"
          value={mode}
          options={[
            { value: "existing", label: "Add an existing user" },
            { value: "invite", label: "Invite by email" },
          ]}
          onChange={(next) => {
            setMode(next);
            action.clear();
          }}
        />

        {mode === "existing" ? (
          <form
            className="grid gap-3"
            onSubmit={async (event) => {
              event.preventDefault();
              if (picked && (await action.run({ action: "admin-grant", userId: picked.id }))) {
                setPicked(null);
                setSearch("");
              }
            }}
          >
            {picked ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-mist px-4 py-3">
                <span>
                  <span className="block font-medium text-navy">{picked.name}</span>
                  <span className="block text-sm [overflow-wrap:anywhere] text-ink/75">
                    {picked.email} · {picked.username}
                  </span>
                </span>
                <button type="button" className="secondary px-3 py-1 text-sm" onClick={() => setPicked(null)}>
                  Change
                </button>
              </div>
            ) : (
              <div className="grid gap-2">
                <label htmlFor="admin-search">Find a registered user</label>
                <input
                  id="admin-search"
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Name, email or username"
                  autoComplete="off"
                  aria-describedby="admin-search-hint"
                />
                <p id="admin-search-hint" className="text-sm text-ink/70">
                  {candidates.length} registered {candidates.length === 1 ? "user isn't" : "users aren't"} admins yet.
                </p>
                {term ? (
                  matches.length ? (
                    <ul className="divide-y divide-line rounded-xl border border-line" aria-label="Matching users">
                      {matches.map((person) => (
                        <li key={person.id}>
                          <button
                            type="button"
                            className="w-full rounded-none bg-transparent px-4 py-2 text-left text-ink hover:bg-mist"
                            onClick={() => setPicked(person)}
                          >
                            <span className="block font-medium text-navy">{person.name}</span>
                            <span className="block text-sm font-normal [overflow-wrap:anywhere] text-ink/75">
                              {person.email} · {person.username}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm" role="status">
                      Nobody matches. To add someone who isn&apos;t registered,{" "}
                      <button type="button" className="bg-transparent p-0 font-normal text-navy underline" onClick={() => setMode("invite")}>
                        invite them by email
                      </button>
                      .
                    </p>
                  )
                ) : null}
              </div>
            )}
            <p className="text-sm text-ink/75">They keep their username and password, get the Admin portal added, and are emailed.</p>
            <Feedback result={action.result} />
            <div>
              <button type="submit" disabled={action.busy || !picked} aria-busy={action.busy}>
                {action.busy ? "Adding…" : picked ? `Make ${picked.name} an admin` : "Make admin"}
              </button>
            </div>
          </form>
        ) : (
          <form
            className="grid gap-3"
            onSubmit={async (event) => {
              event.preventDefault();
              const form = event.currentTarget;
              const data = new FormData(form);
              if (await action.run({ action: "admin-invite", name: String(data.get("name") ?? ""), email: String(data.get("email") ?? "") })) form.reset();
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="platform-admin-name">Name</label>
                <input id="platform-admin-name" name="name" required autoComplete="off" />
              </div>
              <div>
                <label htmlFor="platform-admin-email">Email</label>
                <input id="platform-admin-email" name="email" type="email" required autoComplete="off" />
              </div>
            </div>
            <p className="text-sm text-ink/75">For someone who isn&apos;t registered yet. They get an email to set a password and log in to the Admin portal.</p>
            <Feedback result={action.result} />
            <div>
              <SaveButton busy={action.busy} label="Send invitation" busyLabel="Sending…" />
            </div>
          </form>
        )}
      </div>
      <p className="text-sm text-ink/75">Admins can run the whole site: courses, orders, refunds, users and settings.</p>
    </div>
  );
}

/** Seat hold, Payfast clearing account and Xero, formerly the Admin portal's Settings tab. */
export function PlatformSettingsForm({ settings }: { settings: import("@/lib/profile").PlatformSettingsView }) {
  const action = useProfileAction();
  return (
    <div className="grid gap-5">
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          await action.run({
            action: "platform-settings",
            seatHoldMonths: Number(data.get("seatHoldMonths")),
            holdExtensionFeeCents: Math.round(Number(String(data.get("holdFee") ?? "0").replace(/[\s,]/g, "")) * 100),
            holdReinstatementFeeCents: Math.round(Number(String(data.get("reinstateFee") ?? "0").replace(/[\s,]/g, "")) * 100),
            lapsedExtensionFeeCents: Math.round(Number(String(data.get("lapsedFee") ?? "0").replace(/[\s,]/g, "")) * 100),
            holdExtensionMonths: Number(data.get("holdExtensionMonths")),
            clearingCode: String(data.get("clearingCode") ?? ""),
            bankCode: String(data.get("bankCode") ?? ""),
            salesTaxType: settings.taxRates.length ? String(data.get("salesTaxType") ?? "") || undefined : undefined,
          });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="seat-hold">Seat hold (months)</label>
            <input id="seat-hold" name="seatHoldMonths" type="number" min={1} max={60} required defaultValue={settings.seatHoldMonths} aria-describedby="seat-hold-hint" />
            <p id="seat-hold-hint" className="mt-1 text-sm text-ink/70">
              How long an organisation&apos;s bought seats wait to be accepted before unused ones lapse.
            </p>
          </div>
          <div>
            <label htmlFor="hold-fee">Hold extension fee (R)</label>
            <input
              id="hold-fee"
              name="holdFee"
              inputMode="decimal"
              required
              defaultValue={(settings.holdExtensionFeeCents / 100).toFixed(2)}
              aria-describedby="hold-fee-hint"
            />
            <p id="hold-fee-hint" className="mt-1 text-sm text-ink/70">
              The admin fee an organisation pays through Payfast to extend a running hold on a seat purchase, in its last month. Use 0 for free
              extensions; otherwise at least R5 (Payfast&apos;s minimum).
            </p>
          </div>
          <div>
            <label htmlFor="reinstate-fee">Hold reinstatement fee (R)</label>
            <input
              id="reinstate-fee"
              name="reinstateFee"
              inputMode="decimal"
              required
              defaultValue={(settings.holdReinstatementFeeCents / 100).toFixed(2)}
              aria-describedby="reinstate-fee-hint"
            />
            <p id="reinstate-fee-hint" className="mt-1 text-sm text-ink/70">
              The admin fee an organisation pays through Payfast to reinstate a hold that has already lapsed. Use 0 for free reinstatements;
              otherwise at least R5.
            </p>
          </div>
          <div>
            <label htmlFor="lapsed-fee">Lapsed course extension fee (R)</label>
            <input
              id="lapsed-fee"
              name="lapsedFee"
              inputMode="decimal"
              required
              defaultValue={(settings.lapsedExtensionFeeCents / 100).toFixed(2)}
              aria-describedby="lapsed-fee-hint"
            />
            <p id="lapsed-fee-hint" className="mt-1 text-sm text-ink/70">
              Added once per learner, on top of the course&apos;s monthly extension price, when someone extends course access that has already
              ended (the new months start that day). Not refundable. Use 0 for no extra charge; otherwise at least R5.
            </p>
          </div>
          <div>
            <label htmlFor="hold-extension-months">Hold extension length (months)</label>
            <input
              id="hold-extension-months"
              name="holdExtensionMonths"
              type="number"
              min={1}
              max={24}
              required
              defaultValue={settings.holdExtensionMonths}
              aria-describedby="hold-extension-months-hint"
            />
            <p id="hold-extension-months-hint" className="mt-1 text-sm text-ink/70">
              How much longer each extension holds the unused seats: a running hold moves on from its hold date, and a lapsed one is
              reinstated from the day it is paid (or given). Used for organisations&apos; extensions and the free +N months on the admin Seats tab.
            </p>
          </div>
          <div>
            <label htmlFor="clearing-code">Payfast clearing account code</label>
            <input id="clearing-code" name="clearingCode" maxLength={20} defaultValue={settings.clearingCode} autoComplete="off" aria-describedby="clearing-code-hint" />
            <p id="clearing-code-hint" className="mt-1 text-sm text-ink/70">
              The Xero account that Payfast payments are recorded against.
            </p>
          </div>
          <div>
            <label htmlFor="bank-code">Xero bank account code</label>
            <input id="bank-code" name="bankCode" maxLength={20} defaultValue={settings.bankCode} autoComplete="off" aria-describedby="bank-code-hint" />
            <p id="bank-code-hint" className="mt-1 text-sm text-ink/70">
              The bank account in Xero that EFT and cash payments go into and bank refunds come out of (Billing → Record a payment or refund).
              Find it under Accounting → Chart of accounts, type Bank.
            </p>
          </div>
        </div>
        {settings.taxRates.length ? (
          <div className="max-w-md">
            <label htmlFor="sales-tax">Sales tax rate from Xero</label>
            <select id="sales-tax" name="salesTaxType" defaultValue={settings.salesTaxType}>
              {settings.taxRates.map((rate) => (
                <option key={rate.taxType} value={rate.taxType}>
                  {rate.name}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        <Feedback result={action.result} />
        <div>
          <SaveButton busy={action.busy} />
        </div>
      </form>
      <div className="grid gap-2 border-t border-line pt-4">
        <p className="font-semibold text-navy">Xero</p>
        <p className="text-sm">
          {settings.xeroConnected
            ? settings.paysTax
              ? "Connected. Xero says this organisation is registered for VAT, so prices include VAT."
              : "Connected. Xero says this organisation is not registered for VAT."
            : "Not connected yet. Invoices and credit notes go to Xero once it is."}{" "}
          There is no VAT switch here: it follows Xero.
        </p>
        <p className="text-sm">
          Connect or reconnect Xero, and see whether each outside service is answering, on the Admin portal&apos;s{" "}
          <a href="/admin?tab=system">System tab</a>.
        </p>
      </div>
    </div>
  );
}

export function RefundFeeForm({ cents }: { cents: number }) {
  const action = useProfileAction();
  const [value, setValue] = useState((cents / 100).toFixed(2));
  const rands = Number(value.replace(/[\s,]/g, ""));
  const valid = value.trim() !== "" && Number.isFinite(rands) && rands >= 0 && rands <= 100000;
  return (
    <form
      className="grid gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (valid) await action.run({ action: "refund-admin-fee", cents: Math.round(rands * 100) });
      }}
    >
      <div className="max-w-xs">
        <label htmlFor="refund-fee">Refund admin fee (R)</label>
        <input
          id="refund-fee"
          inputMode="decimal"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-invalid={valid ? undefined : true}
          aria-describedby={valid ? "refund-fee-hint" : "refund-fee-hint refund-fee-error"}
        />
        <p id="refund-fee-hint" className="mt-1 text-sm text-ink/70">
          Kept from every refund, for all courses. A refund is what the student paid, less this fee and the course&apos;s extension price for each
          month (or part month) since they first opened it. Use 0 for no fee.
        </p>
        {valid ? null : <p id="refund-fee-error" className="field-error mt-1 text-sm">Enter an amount from R0 to R100 000.</p>}
      </div>
      <Feedback result={action.result} />
      <div>
        <SaveButton busy={action.busy} />
      </div>
    </form>
  );
}

/** How far through a course (in %) a student can still ask for a refund. */
export function RefundMaxProgressForm({ percent }: { percent: number }) {
  const action = useProfileAction();
  const [value, setValue] = useState(String(percent));
  const number = Number(value.trim());
  const valid = /^\d{1,3}$/.test(value.trim()) && number >= 0 && number <= 100;
  return (
    <form
      className="grid gap-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (valid) await action.run({ action: "refund-max-progress", percent: number });
      }}
    >
      <div className="max-w-xs">
        <label htmlFor="refund-max-progress">No refund after progress of (%)</label>
        <input
          id="refund-max-progress"
          inputMode="numeric"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-invalid={valid ? undefined : true}
          aria-describedby={valid ? "refund-max-progress-hint" : "refund-max-progress-hint refund-max-progress-error"}
        />
        <p id="refund-max-progress-hint" className="mt-1 text-sm text-ink/70">
          Students can&apos;t ask for a refund once their progress on a course is above this. It&apos;s checked when they ask, so a request
          already made still stands. Use 100 to allow refunds until a course is completed.
        </p>
        {valid ? null : <p id="refund-max-progress-error" className="field-error mt-1 text-sm">Enter a whole number from 0 to 100.</p>}
      </div>
      <Feedback result={action.result} />
      <div>
        <SaveButton busy={action.busy} />
      </div>
    </form>
  );
}

/** Turns refund requests on or off for every course. It saves as soon as the admin confirms. */
export function RefundsSwitch({ enabled }: { enabled: boolean }) {
  const action = useProfileAction();
  const { confirm, dialog } = useConfirm();

  async function change(next: boolean) {
    const ok = await confirm(
      next
        ? {
            title: "Turn refunds on?",
            body: "Students see “Request a refund” again on courses they bought for themselves and haven't finished.",
            confirmLabel: "Turn refunds on",
          }
        : {
            title: "Turn refunds off?",
            body: "The “Request a refund” button is hidden everywhere, and new requests are refused. Requests already made stay on the Billing tab and can still be processed or declined.",
            confirmLabel: "Turn refunds off",
            destructive: true,
          },
    );
    if (ok) await action.run({ action: "refunds-enabled", enabled: next });
  }

  return (
    <div className="grid gap-3">
      <Toggle
        checked={enabled}
        onChange={change}
        disabled={action.busy}
        label="Students can request refunds"
        hint={enabled ? "On: the Request a refund button shows on self-paid courses." : "Off: nobody can request a refund."}
      />
      <Feedback result={action.result} />
      {dialog}
    </div>
  );
}

type MfaRole = "admin" | "client" | "student";

const MFA_ROLE_INFO: { role: MfaRole; label: string; hint: string }[] = [
  { role: "admin", label: "Admin portal", hint: "Admins can see everyone's personal information. Keep this on once the site is live." },
  { role: "client", label: "Organisation portal", hint: "Organisation admins see their learners' names, emails and progress." },
  { role: "student", label: "Student portal", hint: "Learners see only their own courses and details." },
];

/** Which portals need a code from an authenticator app as well as the password. */
export function MfaRolesForm({ roles }: { roles: MfaRole[] }) {
  const action = useProfileAction();
  const { confirm, dialog } = useConfirm();
  const [chosen, setChosen] = useState<MfaRole[]>(roles);

  function set(role: MfaRole, on: boolean) {
    action.clear();
    setChosen((current) => (on ? [...current.filter((item) => item !== role), role] : current.filter((item) => item !== role)));
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const turningOff = roles.filter((role) => !chosen.includes(role));
    const turningOn = chosen.filter((role) => !roles.includes(role));
    const names = (list: MfaRole[]) => list.map((role) => MFA_ROLE_INFO.find((item) => item.role === role)?.label).join(", ");
    if (turningOff.length === 0 && turningOn.length === 0) return;
    const offNote = turningOff.includes("admin")
      ? "Anyone with an admin's password could then open the Admin portal and everyone's personal information. The Privacy notice says admins use a code, so turn it back on before the site goes live."
      : "People will sign in to it with their password alone.";
    const onNote = "Everyone who uses it will be asked to set up an authenticator app on their phone the next time they open it.";
    const ok = await confirm({
      title:
        turningOn.length === 0
          ? `Turn off two-step sign-in for the ${names(turningOff)}?`
          : turningOff.length === 0
            ? `Turn on two-step sign-in for the ${names(turningOn)}?`
            : "Change two-step sign-in?",
      body:
        turningOn.length > 0 && turningOff.length > 0 ? (
          <ul className="grid list-disc gap-2 pl-5">
            <li>
              Off for the {names(turningOff)}. {offNote}
            </li>
            <li>
              On for the {names(turningOn)}. {onNote}
            </li>
          </ul>
        ) : turningOff.length > 0 ? (
          offNote
        ) : (
          onNote
        ),
      confirmLabel: turningOn.length === 0 ? "Turn it off" : turningOff.length === 0 ? "Turn it on" : "Save changes",
      destructive: turningOff.length > 0,
    });
    if (!ok) return;
    await action.run({ action: "mfa-roles", roles: chosen });
  }

  return (
    <form className="grid gap-4" onSubmit={save}>
      {MFA_ROLE_INFO.map((item) => (
        <Toggle key={item.role} checked={chosen.includes(item.role)} onChange={(on) => set(item.role, on)} label={item.label} hint={item.hint} />
      ))}
      <Feedback result={action.result} />
      <div>
        <SaveButton busy={action.busy} />
      </div>
      {dialog}
    </form>
  );
}

// ---- Organisation ----

export function OrganisationForm({
  name,
  billingEmail,
  vatRegistered,
  vatNumber,
  canEdit,
}: {
  name: string;
  billingEmail: string;
  vatRegistered: boolean;
  vatNumber: string;
  /** Only admins with Organisation settings can change these. */
  canEdit: boolean;
}) {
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
      {canEdit ? null : <ReadOnlyNote />}
      <fieldset disabled={!canEdit} className="grid gap-4">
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
        <Toggle checked={vat} onChange={setVat} disabled={!canEdit} label="VAT registered" hint="Turn this on if your organisation is registered for VAT." />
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
      </fieldset>
      <Feedback result={action.result} />
      {canEdit ? (
        <div>
          <SaveButton busy={action.busy} />
        </div>
      ) : null}
    </form>
  );
}

function ReadOnlyNote() {
  return (
    <p className="rounded-xl bg-mist px-4 py-3 text-sm">
      Only an organisation admin with the <strong>Organisation settings</strong> permission can change this.
    </p>
  );
}

type OrgAdmin = { id: string; name: string; email: string; emailConfirmed: boolean; permissions: OrgPermission[] };

/** Ticks for each organisation permission, as a list (used when adding an admin). */
function PermissionChecks({
  idPrefix,
  value,
  onChange,
  disabled,
  legend,
}: {
  idPrefix: string;
  value: OrgPermission[];
  onChange: (next: OrgPermission[]) => void;
  disabled?: boolean;
  legend: string;
}) {
  return (
    <fieldset className="grid gap-2" disabled={disabled}>
      <legend className="sr-only">{legend}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {ORG_PERMISSIONS.map((permission) => {
          const id = `${idPrefix}-${permission}`;
          return (
            <div key={permission} className="flex items-start gap-2">
              <input
                id={id}
                type="checkbox"
                className="mt-1 h-4 w-4 shrink-0"
                checked={value.includes(permission)}
                onChange={(event) => onChange(event.target.checked ? [...value, permission] : value.filter((item) => item !== permission))}
                aria-describedby={`${id}-hint`}
              />
              <label htmlFor={id} className="m-0 font-normal">
                <span className="block text-sm font-semibold">{orgPermissionInfo[permission].label}</span>
                <span id={`${id}-hint`} className="block text-sm text-ink/70">
                  {orgPermissionInfo[permission].hint}
                </span>
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

/** One admin's table row: who they are, a tick per permission, and Save / Remove for those who manage the organisation. */
function OrgAdminRow({
  person,
  selfId,
  canManage,
  canRemove,
  onlyHolderOf,
}: {
  person: OrgAdmin;
  selfId: string;
  canManage: boolean;
  canRemove: boolean;
  /** Permissions nobody else has: they stay ticked until another admin is given them. */
  onlyHolderOf: OrgPermission[];
}) {
  const action = useProfileAction();
  const [permissions, setPermissions] = useState<OrgPermission[]>(person.permissions);
  const saved = [...person.permissions].sort().join();
  const changed = [...permissions].sort().join() !== saved;
  const isSelf = person.id === selfId;
  const { confirm, dialog } = useConfirm();
  return (
    <tr>
      <th scope="row" className="min-w-48 font-normal normal-case">
        <span className="block font-medium text-navy">
          {person.name}
          {isSelf ? <span className="font-normal text-ink/70"> (you)</span> : null}
        </span>
        <span className="block text-sm [overflow-wrap:anywhere] text-ink/75">{person.email}</span>
        {person.emailConfirmed ? null : <span className="block text-xs text-ink/70">Invitation not accepted yet</span>}
      </th>
      {ORG_PERMISSIONS.map((permission) => {
        const has = permissions.includes(permission);
        const locked = has && onlyHolderOf.includes(permission);
        const label = `${orgPermissionInfo[permission].label} for ${person.name}`;
        return (
          <td key={permission} className="text-center">
            {canManage ? (
              <input
                type="checkbox"
                className="h-4 w-4"
                aria-label={locked ? `${label} (the only admin with it, so it stays on)` : label}
                title={locked ? "The only admin with this permission. Give it to another admin before turning it off here." : undefined}
                checked={has}
                disabled={action.busy || locked}
                onChange={(event) => setPermissions(event.target.checked ? [...permissions, permission] : permissions.filter((item) => item !== permission))}
              />
            ) : (
              <span aria-label={`${label}: ${has ? "yes" : "no"}`} role="img" className={has ? "font-bold text-emerald-700" : "text-ink/70"}>
                {has ? "✓" : "—"}
              </span>
            )}
          </td>
        );
      })}
      {canManage ? (
        <td>
          <div className="grid justify-items-end gap-1.5">
            {changed ? (
              <div className="flex flex-wrap justify-end gap-1.5">
                <button
                  type="button"
                  className="px-3 py-1 text-sm"
                  disabled={action.busy}
                  aria-busy={action.busy}
                  onClick={async () => {
                    if (isSelf && person.permissions.includes("org_settings") && !permissions.includes("org_settings")) {
                      const ok = await confirm({ title: "Remove your own Organisation settings permission?", body: "You won't be able to change admins or organisation details afterwards.", confirmLabel: "Remove my permission", destructive: true });
                      if (!ok) return;
                    }
                    action.run({ action: "org-admin-permissions", userId: person.id, permissions });
                  }}
                >
                  {action.busy ? "Saving…" : "Save"}
                  <span className="sr-only"> permissions for {person.name}</span>
                </button>
                <button type="button" className="secondary px-3 py-1 text-sm" onClick={() => setPermissions(person.permissions)}>
                  Undo<span className="sr-only"> changes for {person.name}</span>
                </button>
              </div>
            ) : null}
            {canRemove && !isSelf && onlyHolderOf.length > 0 ? (
              <p className="w-32 text-right text-xs leading-snug text-ink/70">Can&apos;t remove: only admin with a permission</p>
            ) : null}
            {canRemove && !isSelf && onlyHolderOf.length === 0 ? (
              <button
                type="button"
                className="secondary px-3 py-1 text-sm"
                disabled={action.busy}
                onClick={async () => {
                  const ok = await confirm({ title: `Remove ${person.name} as an organisation admin?`, body: "They lose access to the Organisation portal.", confirmLabel: "Remove admin", destructive: true });
                  if (ok) action.run({ action: "org-admin-remove", userId: person.id });
                }}
              >
                Remove<span className="sr-only"> {person.name}</span>
              </button>
            ) : null}
            <Feedback result={action.result} />
            {dialog}
          </div>
        </td>
      ) : null}
    </tr>
  );
}

/** Invite a new organisation admin with chosen permissions. */
function AddOrgAdminForm({ initial, onDone, onCancel, title = "Add an organisation admin" }: { initial: OrgPermission[]; onDone?: () => void; onCancel?: () => void; title?: string }) {
  const action = useProfileAction();
  const [permissions, setPermissions] = useState<OrgPermission[]>(initial);
  const prefix = useId();
  return (
    <form
      className="grid gap-3 rounded-xl border border-line bg-white p-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        const ok = await action.run({ action: "org-admin-invite", name: String(data.get("name") ?? ""), email: String(data.get("email") ?? ""), permissions });
        if (ok) {
          form.reset();
          onDone?.();
        }
      }}
    >
      <p className="font-semibold text-navy">{title}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${prefix}-name`}>Name</label>
          <input id={`${prefix}-name`} name="name" required autoComplete="off" />
        </div>
        <div>
          <label htmlFor={`${prefix}-email`}>Email</label>
          <input id={`${prefix}-email`} name="email" type="email" required autoComplete="off" />
        </div>
      </div>
      <p className="text-sm font-semibold">What they can do</p>
      <PermissionChecks idPrefix={`${prefix}-perm`} legend="Permissions for the new admin" value={permissions} onChange={setPermissions} />
      <p className="text-sm text-ink/75">New people get an email to set a password. Their permissions can be changed later.</p>
      <Feedback result={action.result} />
      <div className="flex gap-2">
        <SaveButton busy={action.busy} label="Invite admin" busyLabel="Inviting…" />
        {onCancel ? (
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}

export function OrganisationAdmins({ admins, selfId, canManage }: { admins: OrgAdmin[]; selfId: string; canManage: boolean }) {
  const [adding, setAdding] = useState(false);
  const onlyHolderOf = (id: string) =>
    ORG_PERMISSIONS.filter((permission) => admins.every((other) => other.id === id || !other.permissions.includes(permission)));
  return (
    <div className="grid gap-3">
      {canManage ? null : <ReadOnlyNote />}
      <p className="text-sm text-ink/75">
        {admins.length === 1
          ? "As your organisation's only admin, you keep every permission. Add another admin to share them out."
          : "Every permission must stay with at least one admin, so a tick that only one admin has can't be turned off until someone else has it."}
      </p>
      <TableWrap label="Organisation admins">
        <table className="compact">
          <thead>
            <tr>
              <th scope="col">Admin</th>
              {ORG_PERMISSIONS.map((permission) => (
                <th key={permission} scope="col" className="w-24 text-center leading-tight !whitespace-normal" title={orgPermissionInfo[permission].hint}>
                  {orgPermissionInfo[permission].label}
                </th>
              ))}
              {canManage ? (
                <th scope="col" className="text-right">
                  <span className="sr-only">Actions</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {admins.map((person) => (
              <OrgAdminRow
                key={person.id}
                person={person}
                selfId={selfId}
                canManage={canManage}
                canRemove={admins.length > 1}
                onlyHolderOf={onlyHolderOf(person.id)}
              />
            ))}
          </tbody>
        </table>
      </TableWrap>
      <dl className="grid gap-1 text-sm text-ink/75 sm:grid-cols-2">
        {ORG_PERMISSIONS.map((permission) => (
          <div key={permission}>
            <dt className="inline font-semibold">{orgPermissionInfo[permission].label}: </dt>
            <dd className="inline">{orgPermissionInfo[permission].hint}</dd>
          </div>
        ))}
      </dl>
      {canManage ? (
        adding ? (
          <AddOrgAdminForm initial={DEFAULT_NEW_ADMIN_PERMISSIONS} onDone={() => setAdding(false)} onCancel={() => setAdding(false)} />
        ) : (
          <div>
            <button type="button" className="secondary" onClick={() => setAdding(true)}>
              Add an admin
            </button>
          </div>
        )
      ) : null}
    </div>
  );
}

/** Before deleting: pass the permissions only you hold to a current admin, or invite a new one. */
function HandOver({ handoff }: { handoff: NonNullable<DeletionCheck["handoff"]> }) {
  const action = useProfileAction();
  const [choice, setChoice] = useState(handoff.candidates[0]?.id ?? "");
  const [inviting, setInviting] = useState(handoff.candidates.length === 0);
  const labels = handoff.permissions.map((permission) => orgPermissionInfo[permission].label).join(", ");
  return (
    <div className="grid gap-3 rounded-xl border border-line bg-mist p-4">
      <p className="font-semibold text-navy">{handoff.required ? "Hand over your organisation first" : "Hand over your organisation (optional)"}</p>
      <p className="text-sm">
        Someone needs to take over: <strong>{labels}</strong>.
      </p>
      {handoff.candidates.length ? (
        <div className="grid gap-2">
          <label htmlFor="handover-admin">Give these to a current admin</label>
          <div className="flex flex-wrap items-center gap-2">
            <select id="handover-admin" className="max-w-sm" value={choice} onChange={(event) => setChoice(event.target.value)}>
              {handoff.candidates.map((person) => (
                <option key={person.id} value={person.id}>
                  {person.name} ({person.email})
                </option>
              ))}
            </select>
            <button type="button" disabled={action.busy || !choice} aria-busy={action.busy} onClick={() => action.run({ action: "org-handover", userId: choice })}>
              {action.busy ? "Handing over…" : "Hand over"}
            </button>
          </div>
          <Feedback result={action.result} />
        </div>
      ) : null}
      {inviting ? (
        <AddOrgAdminForm
          title={handoff.candidates.length ? "Or invite a new admin to take over" : "Invite an admin to take over"}
          initial={[...new Set<OrgPermission>([...DEFAULT_NEW_ADMIN_PERMISSIONS, ...handoff.permissions])]}
          onCancel={handoff.candidates.length ? () => setInviting(false) : undefined}
        />
      ) : (
        <div>
          <button type="button" className="secondary" onClick={() => setInviting(true)}>
            Invite a new admin instead
          </button>
        </div>
      )}
    </div>
  );
}

// ---- Admin: "How did you hear about us?" answers ----

export function ReferralSourcesManager({ sources }: { sources: { id: string; label: string; asksDetail: boolean }[] }) {
  const action = useProfileAction();
  const { confirm, dialog } = useConfirm();
  const [asksDetail, setAsksDetail] = useState(false);
  return (
    <div className="grid gap-4">
      <ul className="divide-y divide-line rounded-xl border border-line">
        {sources.map((source) => (
          <li key={source.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <span>
              <span className="font-medium text-navy">{source.label}</span>
              {source.asksDetail ? <span className="block text-sm text-ink/70">Asks them to tell us more</span> : null}
            </span>
            {sources.length > 1 ? (
              <button
                type="button"
                className="secondary px-3 py-1 text-sm"
                disabled={action.busy}
                onClick={async () => {
                  const ok = await confirm({ title: `Stop offering “${source.label}”?`, body: "People who already chose it keep it in the Sources report.", confirmLabel: "Stop offering it" });
                  if (ok) action.run({ action: "referral-source-remove", id: source.id });
                }}
              >
                Remove<span className="sr-only"> {source.label}</span>
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      <form
        className="grid gap-3 rounded-xl border border-line p-4"
        onSubmit={async (event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const label = String(new FormData(form).get("label") ?? "");
          if (await action.run({ action: "referral-source-add", label, asksDetail })) {
            form.reset();
            setAsksDetail(false);
          }
        }}
      >
        <div className="max-w-md">
          <label htmlFor="referral-new">Add an answer</label>
          <input id="referral-new" name="label" required maxLength={60} placeholder="e.g. LinkedIn" autoComplete="off" />
        </div>
        <Toggle checked={asksDetail} onChange={setAsksDetail} label="Ask them to tell us more" hint="Shows an optional text box when this answer is chosen, like Other." />
        <Feedback result={action.result} />
      {dialog}
        <div>
          <SaveButton busy={action.busy} label="Add answer" busyLabel="Adding…" />
        </div>
      </form>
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
      <p className="text-sm text-ink/70">
        Add whichever applies to you. They are used only for your CPD credits: when you complete a course we send your HPCSA number to the HPCSA
        in our weekly CEU submission, and your completion email includes both numbers so you can apply for nursing CPD points yourself. They are
        stored encrypted.
      </p>
      <Feedback result={action.result} />
      <div>
        <SaveButton busy={action.busy} />
      </div>
    </form>
  );
}

// ---- Deleting the account ----

/** The Delete account panel: the consequences, or why it can't be done, then a typed confirmation. */
export function DeleteAccount({ blocked, warnings, handoff }: DeletionCheck) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [typed, setTyped] = useState("");
  const { post, busy, error, clear } = useSubmit();

  const consequences = (
    <ul className="grid list-disc gap-1.5 pl-5 text-sm">
      {warnings.map((warning) => (
        <li key={warning}>{warning}</li>
      ))}
    </ul>
  );

  async function remove() {
    // Stays busy: the page is about to change.
    const reply = await post("/api/profile", { action: "delete-account", confirmation: typed }, { leaving: true });
    if (reply) window.location.assign("/?account=deleted");
  }

  return (
    <div className="grid gap-4">
      <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-950">
        <p className="font-semibold">Deleting your account is permanent and can&apos;t be undone.</p>
        <div className="mt-2">{consequences}</div>
      </div>
      {blocked ? (
        <p className="rounded-xl border border-line bg-mist px-4 py-3 font-medium text-navy" role="note">
          {blocked}
        </p>
      ) : null}
      {handoff ? <HandOver handoff={handoff} /> : null}
      <div>
        <button
          type="button"
          className="danger"
          disabled={Boolean(blocked)}
          onClick={() => {
            setTyped("");
            clear();
            dialog.current?.showModal();
          }}
        >
          Delete my account
        </button>
      </div>
      <Modal dialog={dialog} size="sm" labelledBy={headingId}>
        <form
          className="grid gap-4 p-6"
          onSubmit={(event) => {
            event.preventDefault();
            remove();
          }}
        >
          <h2 id={headingId} className="text-xl font-semibold text-navy">
            Delete your account?
          </h2>
          <p className="font-medium">Once it is deleted you can no longer log in or use CDE Academy with this account.</p>
          {consequences}
          <div>
            <label htmlFor="delete-confirm">
              Type <strong>DELETE</strong> to confirm
            </label>
            <input id="delete-confirm" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" spellCheck={false} />
          </div>
          <FormStatus error={error} />
          <div className="flex justify-end gap-2">
            <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
              Keep my account
            </button>
            <button type="submit" className="danger" disabled={busy || typed.trim().toUpperCase() !== "DELETE"} aria-busy={busy}>
              {busy ? "Deleting…" : "Delete account"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
