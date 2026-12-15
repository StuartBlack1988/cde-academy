"use client";

import { useRef, useState } from "react";
import { useSubmit } from "@/lib/use-submit";
import { Modal } from "./modal";
import { FormStatus } from "./ui";

const roleChoices = [
  { value: "admin", label: "Admin", hint: "Runs this site: courses, orders, users and settings." },
  { value: "student", label: "Student", hint: "Can buy and take courses." },
  { value: "client", label: "Organisation", hint: "Buys seats for an organisation and invites learners." },
] as const;

type RoleValue = (typeof roleChoices)[number]["value"];

/** "Invite" button next to the Users heading; opens a dialog to invite someone with any mix of roles. */
export function InviteUser() {
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [roles, setRoles] = useState<Set<RoleValue>>(new Set());
  const { post, busy: sending, error, message, setError, setMessage, clear } = useSubmit();

  function open() {
    form.current?.reset();
    setRoles(new Set());
    clear();
    dialog.current?.showModal();
  }

  function close() {
    dialog.current?.close();
  }

  function toggle(role: RoleValue, on: boolean) {
    setRoles((current) => {
      const next = new Set(current);
      if (on) next.add(role);
      else next.delete(role);
      return next;
    });
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const data = new FormData(event.currentTarget);
    if (roles.size === 0) {
      setError("Choose at least one role.");
      return;
    }
    const reply = await post(
      "/api/admin",
      {
        action: "invite",
        name: String(data.get("name") ?? ""),
        email: String(data.get("email") ?? ""),
        roles: [...roles],
        organisationName: roles.has("client") ? String(data.get("organisationName") ?? "") : undefined,
      },
      { refresh: true },
    );
    if (!reply) return;
    if (!reply.message) setMessage("Invitation sent.");
    form.current?.reset();
    setRoles(new Set());
  }

  return (
    <>
      <button type="button" onClick={open}>
        Invite
      </button>
      <Modal dialog={dialog} size="sm" labelledBy="invite-heading">
        <form ref={form} onSubmit={submit} className="grid gap-4 p-6" noValidate>
          <div className="flex items-start justify-between gap-4">
            <h2 id="invite-heading" className="text-xl font-semibold text-navy">
              Invite someone
            </h2>
            <button type="button" className="secondary px-3 py-1 text-sm" onClick={close}>
              Close
            </button>
          </div>
          <div>
            <label htmlFor="invite-name">Name</label>
            <input id="invite-name" name="name" autoComplete="off" required />
          </div>
          <div>
            <label htmlFor="invite-email">Email</label>
            <input id="invite-email" name="email" type="email" autoComplete="off" required />
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-semibold">Roles</legend>
            {roleChoices.map((choice) => (
              <label key={choice.value} className="flex items-start gap-3 font-normal">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0"
                  checked={roles.has(choice.value)}
                  onChange={(event) => toggle(choice.value, event.target.checked)}
                />
                <span>
                  <span className="font-semibold">{choice.label}</span>
                  <span className="block text-sm text-ink/70">{choice.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {roles.has("client") ? (
            <div>
              <label htmlFor="invite-organisation">Organisation name</label>
              <input id="invite-organisation" name="organisationName" autoComplete="off" placeholder="Leave empty to use “Name’s organisation”" />
            </div>
          ) : null}
          <p className="text-sm text-ink/75">
            New people get an email to set a password. Someone who already has an account gets the new roles and an email saying so.
          </p>
          <FormStatus error={error} message={message} />
          <div className="flex justify-end gap-2">
            <button type="button" className="secondary" onClick={close}>
              Cancel
            </button>
            <button type="submit" disabled={sending} aria-busy={sending}>
              {sending ? "Sending…" : "Send invitation"}
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}
