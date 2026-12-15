"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "./modal";

export type ConfirmOptions = {
  /** The question, e.g. "Cancel this invite?". */
  title: string;
  /** What happens next, in a sentence or two. */
  body?: React.ReactNode;
  /** The button that goes ahead: name the action ("Cancel invite"), never just "OK". */
  confirmLabel: string;
  cancelLabel?: string;
  /** Red button, for actions that remove, end or can't be undone. */
  destructive?: boolean;
};

/**
 * The site's "are you sure?" step, in place of window.confirm: the same dialog everywhere, with
 * the action named on the button and destructive ones in red. Render `dialog` once in the
 * component, then `if (!(await confirm({...}))) return;`. Escape, Close and Cancel all answer no.
 */
export function useConfirm() {
  const dialog = useRef<HTMLDialogElement>(null);
  const answer = useRef<((ok: boolean) => void) | null>(null);
  const [options, setOptions] = useState<ConfirmOptions | null>(null);

  const confirm = useCallback(
    (next: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        answer.current?.(false);
        answer.current = resolve;
        setOptions(next);
      }),
    [],
  );

  useEffect(() => {
    const element = dialog.current;
    if (options && element && !element.open) element.showModal();
  }, [options]);

  // The answer is given when the dialog's close event fires, however it closed (Escape and Close are a
  // no). Answering before that would let this close event answer a confirm() asked straight after.
  const result = useRef(false);
  const settle = (ok: boolean) => {
    result.current = ok;
    if (dialog.current?.open) dialog.current.close();
    else closed();
  };
  const closed = () => {
    const resolve = answer.current;
    const ok = result.current;
    answer.current = null;
    result.current = false;
    // Forget the question, so an effect React re-runs later (e.g. reconnecting the subtree during a
    // router.refresh) doesn't open the dialog again.
    setOptions(null);
    resolve?.(ok);
  };

  const element = (
    <Modal dialog={dialog} title={options?.title} size="sm" onClose={closed}>
      {options ? (
        <>
          {options.body ? <div className="text-ink/85">{options.body}</div> : null}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="secondary" onClick={() => settle(false)}>
              {options.cancelLabel ?? "Cancel"}
            </button>
            <button type="button" className={options.destructive ? "danger" : undefined} onClick={() => settle(true)}>
              {options.confirmLabel}
            </button>
          </div>
        </>
      ) : null}
    </Modal>
  );

  return { confirm, dialog: element };
}
