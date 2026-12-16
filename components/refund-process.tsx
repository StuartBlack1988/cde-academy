"use client";

import { useRef, useState } from "react";
import { rands } from "@/lib/format";
import { useSubmit } from "@/lib/use-submit";
import { useConfirm, type ConfirmOptions } from "./confirm-dialog";
import { Modal } from "./modal";
import { FormStatus, Segmented } from "./ui";

type BankNeeded = { banks: { value: string; label: string }[]; amountCents: number; pfPaymentId: string };
type Reply = { bankAccountNeeded?: BankNeeded };

/**
 * Processes a refund request (Billing → Refund requests). When Payfast pays this refund into a bank
 * account (the payment wasn't made by card), it asks for the buyer's account and sends again. The
 * account goes to Payfast with the refund and is not kept.
 */
export function RefundProcessButton({
  requestId,
  payfastOutcome,
  label,
  confirm: confirmOptions,
  variant,
  learner,
}: {
  requestId: string;
  payfastOutcome?: "not_sent";
  label: string;
  confirm: ConfirmOptions;
  variant?: "secondary";
  learner: string;
}) {
  const { post, busy, error, message, setMessage } = useSubmit();
  const bank = useSubmit();
  const { confirm, dialog: confirmDialog } = useConfirm();
  const dialog = useRef<HTMLDialogElement>(null);
  const [needed, setNeeded] = useState<BankNeeded | null>(null);
  const [accountType, setAccountType] = useState<"current" | "savings">("current");

  const body = { action: "refund", requestId, decision: "process", ...(payfastOutcome ? { payfastOutcome } : {}) };

  async function process() {
    if (busy || !(await confirm(confirmOptions))) return;
    const reply = await post<Reply>("/api/admin", body, { refresh: true });
    if (!reply) return;
    if (reply.bankAccountNeeded) {
      setNeeded(reply.bankAccountNeeded);
      bank.clear();
      dialog.current?.showModal();
      return;
    }
    setMessage("Refunded.");
  }

  async function sendWithBank(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const reply = await bank.post<Reply>(
      "/api/admin",
      {
        // No payfastOutcome: asking for the account put the request back to "requested".
        action: "refund",
        requestId,
        decision: "process",
        bankAccount: {
          holder: text("holder"),
          bank: text("bank"),
          branchCode: text("branchCode").replace(/\s/g, ""),
          accountNumber: text("accountNumber").replace(/\s/g, ""),
          accountType,
        },
      },
      { refresh: true },
    );
    if (!reply) return;
    if (reply.bankAccountNeeded) {
      // Another payment in the same refund also pays out to a bank: same account, sent again.
      setNeeded(reply.bankAccountNeeded);
      return;
    }
    dialog.current?.close();
    setMessage("Refunded.");
  }

  return (
    <div className="inline-grid gap-1">
      <button type="button" className={variant} disabled={busy} onClick={process}>
        {busy ? "Processing…" : label}
      </button>
      <FormStatus error={error} message={message} className="text-sm" />
      {confirmDialog}
      <Modal dialog={dialog} size="md" title="Bank account for the refund" subtitle={learner}>
        {needed ? (
          <form className="grid gap-4" onSubmit={sendWithBank} autoComplete="off">
            <p className="text-sm">
              Payment {needed.pfPaymentId} wasn&apos;t made by card, so Payfast pays the {rands(needed.amountCents)} refund into the buyer&apos;s bank
              account. Ask the buyer for their account details. They go to Payfast with the refund and aren&apos;t saved here.
            </p>
            <div>
              <label htmlFor={`holder-${requestId}`}>Account holder</label>
              <input id={`holder-${requestId}`} name="holder" required maxLength={255} />
            </div>
            <div>
              <label htmlFor={`bank-${requestId}`}>Bank</label>
              <select id={`bank-${requestId}`} name="bank" required defaultValue="">
                <option value="" disabled>
                  Choose the bank
                </option>
                {needed.banks.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={`branch-${requestId}`}>Branch code</label>
                <input id={`branch-${requestId}`} name="branchCode" required inputMode="numeric" pattern="\s*\d{1,6}\s*" maxLength={8} title="Up to 6 digits" />
              </div>
              <div>
                <label htmlFor={`account-${requestId}`}>Account number</label>
                <input id={`account-${requestId}`} name="accountNumber" required inputMode="numeric" pattern="[\d\s]{1,16}" maxLength={16} title="Up to 12 digits" />
              </div>
            </div>
            <Segmented
              legend="Account type"
              name={`acc-type-${requestId}`}
              value={accountType}
              options={[
                { value: "current", label: "Current / cheque" },
                { value: "savings", label: "Savings" },
              ]}
              onChange={setAccountType}
              showLegend
            />
            <FormStatus error={bank.error} />
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              <button type="submit" className="danger" disabled={bank.busy} aria-busy={bank.busy}>
                {bank.busy ? "Refunding…" : `Refund ${rands(needed.amountCents)}`}
              </button>
            </div>
          </form>
        ) : null}
      </Modal>
    </div>
  );
}
