"use client";

import { type RefObject, useEffect, useId } from "react";

const sizes = {
  sm: "w-[min(28rem,calc(100vw-2rem))]",
  md: "w-[min(32rem,calc(100vw-2rem))]",
  lg: "w-[min(44rem,calc(100vw-2rem))]",
  xl: "w-[min(48rem,calc(100vw-2rem))]",
} as const;

/**
 * How the person may leave the dialog without using its own buttons:
 * - "close" (the default): Escape, a click on the backdrop or the Close button closes it (through
 *   `onRequestClose` when given, e.g. to check for unsaved changes).
 * - "none": they can't; the dialog's buttons are the only way out (Terms acceptance).
 * - a function: Escape calls it instead of closing (e.g. counts as Skip). There's no Close button
 *   or backdrop close, so a stray click can't throw an answer away.
 */
export type Dismiss = "close" | "none" | (() => void);

/**
 * The one dialog shell for the site: a native modal <dialog> with the shared sizes, a height that
 * never passes the screen (it scrolls inside, so a phone keyboard can't hide the buttons) and one
 * backdrop. With `title` it draws the standard header (heading, optional subtitle, Close); without
 * it the children draw their own, and `labelledBy` names the heading.
 */
export function Modal({
  dialog,
  title,
  subtitle,
  labelledBy,
  describedBy,
  size = "md",
  dismiss = "close",
  onRequestClose,
  onClose,
  autoOpen = false,
  scroll = true,
  children,
}: {
  dialog: RefObject<HTMLDialogElement | null>;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  labelledBy?: string;
  describedBy?: string;
  size?: keyof typeof sizes;
  dismiss?: Dismiss;
  onRequestClose?: () => void;
  /** Runs whenever the dialog closes, however it closed. */
  onClose?: () => void;
  /** Open as soon as it mounts (prompts shown on page load). */
  autoOpen?: boolean;
  /** False when the children scroll a part of themselves (a fixed header and footer). */
  scroll?: boolean;
  children: React.ReactNode;
}) {
  const headingId = useId();
  const close = () => (onRequestClose ? onRequestClose() : dialog.current?.close());

  useEffect(() => {
    const element = dialog.current;
    if (autoOpen && element && !element.open) element.showModal();
  }, [autoOpen, dialog]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={title ? headingId : labelledBy}
      aria-describedby={describedBy}
      className={`m-auto max-h-[calc(100dvh-2rem)] ${scroll ? "overflow-y-auto" : "overflow-hidden"} rounded-2xl border border-line bg-white p-0 text-ink shadow-2xl backdrop:bg-deep/60 ${sizes[size]}`}
      onCancel={(event) => {
        event.preventDefault();
        if (dismiss === "close") close();
        else if (typeof dismiss === "function") dismiss();
      }}
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop lands on the dialog element itself.
        if (dismiss === "close" && event.target === event.currentTarget) close();
      }}
    >
      {title ? (
        <div className="grid gap-4 p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id={headingId} className="text-xl font-semibold text-navy">
                {title}
              </h2>
              {subtitle ? <p className="text-sm text-ink/75">{subtitle}</p> : null}
            </div>
            {dismiss === "close" ? (
              <button type="button" className="secondary shrink-0 px-3 py-1 text-sm" onClick={close}>
                Close
              </button>
            ) : null}
          </div>
          {children}
        </div>
      ) : (
        children
      )}
    </dialog>
  );
}
