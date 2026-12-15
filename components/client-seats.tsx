"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { PayButton } from "./pay-form";
import { readJson } from "@/lib/read-json";

const rands = (cents: number) => `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** A native modal dialog with a heading, a Close button and backdrop-click to close. */
function Modal({
  dialog,
  title,
  children,
}: {
  dialog: React.RefObject<HTMLDialogElement | null>;
  title: string;
  children: React.ReactNode;
}) {
  const headingId = useId();
  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      className="m-auto w-full max-w-md rounded-2xl border border-line p-0 shadow-xl backdrop:bg-navy/40"
      onClick={(event) => {
        if (event.target === event.currentTarget) dialog.current?.close();
      }}
    >
      <div className="grid gap-4 p-6">
        <div className="flex items-start justify-between gap-4">
          <h2 id={headingId} className="text-xl font-semibold text-navy">
            {title}
          </h2>
          <button type="button" className="secondary px-3 py-1 text-sm" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

type BuyCourse = { slug: string; title: string; seatPriceCents: number };

/** "Buy seats": choose a course and how many seats, see the total worked out, then pay with Payfast. */
export function BuySeats({ courses, openFor }: { courses: BuyCourse[]; /** A course slug to open the dialog for, e.g. from a course page link. */ openFor?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [slug, setSlug] = useState(courses.find((item) => item.slug === openFor)?.slug ?? courses[0]?.slug ?? "");

  useEffect(() => {
    if (openFor && courses.some((item) => item.slug === openFor)) dialog.current?.showModal();
  }, [openFor, courses]);
  const [quantity, setQuantity] = useState("1");
  const course = courses.find((item) => item.slug === slug) ?? courses[0];
  const count = Number.parseInt(quantity, 10);
  const valid = Number.isInteger(count) && count >= 1 && count <= 500;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setQuantity("1");
          dialog.current?.showModal();
        }}
        disabled={courses.length === 0}
      >
        Buy seats
      </button>
      <Modal dialog={dialog} title="Buy seats">
        {course ? (
          <div className="grid gap-4">
            {courses.length > 1 ? (
              <div>
                <label htmlFor="buy-course">Course</label>
                <select id="buy-course" value={slug} onChange={(event) => setSlug(event.target.value)}>
                  {courses.map((item) => (
                    <option key={item.slug} value={item.slug}>
                      {item.title}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <p className="font-medium text-navy">{course.title}</p>
            )}
            <div className="max-w-40">
              <label htmlFor="buy-quantity">Number of seats</label>
              <input
                id="buy-quantity"
                type="number"
                inputMode="numeric"
                min={1}
                max={500}
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                aria-invalid={valid ? undefined : true}
                aria-describedby={valid ? undefined : "buy-quantity-error"}
              />
              {valid ? null : (
                <p id="buy-quantity-error" className="field-error mt-1 text-sm">
                  Enter a number of seats from 1 to 500.
                </p>
              )}
            </div>
            <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 rounded-xl border border-line p-4 text-sm" aria-live="polite">
              <dt>Price per seat</dt>
              <dd className="text-right tabular-nums">{rands(course.seatPriceCents)}</dd>
              <dt>Seats</dt>
              <dd className="text-right tabular-nums">× {valid ? count : "—"}</dd>
              <dt className="border-t border-line pt-2 font-semibold text-navy">Total</dt>
              <dd className="border-t border-line pt-2 text-right text-lg font-semibold text-navy tabular-nums">
                {valid ? rands(course.seatPriceCents * count) : "—"}
              </dd>
            </dl>
            <p className="text-sm text-ink/75">
              You&apos;ll pay on Payfast. The seats show here once the payment comes through, ready to invite students.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
                Cancel
              </button>
              {valid ? (
                <PayButton
                  label={`Pay ${rands(course.seatPriceCents * count)}`}
                  endpoint="/api/client"
                  body={{ action: "buy-seats", courseSlug: course.slug, quantity: count }}
                />
              ) : null}
            </div>
          </div>
        ) : (
          <p>No courses are on sale yet.</p>
        )}
      </Modal>
    </>
  );
}

type InviteTarget = { poolId: string; courseTitle: string; seatsLeft: number; holdUntil: string; accessMonths: number };

/** "Invite students": choose the course, then name and email; the seat comes from the purchase that lapses first. */
export function InviteStudents({ targets }: { targets: InviteTarget[] }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [poolId, setPoolId] = useState(targets[0]?.poolId ?? "");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [, startRefresh] = useTransition();
  const target = targets.find((item) => item.poolId === poolId) ?? targets[0];

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || !target) return;
    const data = new FormData(event.currentTarget);
    setSending(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch("/api/client", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "invite",
          poolId: target.poolId,
          name: String(data.get("name") ?? ""),
          email: String(data.get("email") ?? ""),
          confirmShare: data.get("confirmShare") === "on",
        }),
      });
      const json = (await readJson(response).catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(json.error ?? "That did not work. Please try again.");
        return;
      }
      setMessage(`Invitation sent to ${String(data.get("email"))}.`);
      form.current?.reset();
      startRefresh(() => router.refresh());
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  if (targets.length === 0) {
    return (
      <button type="button" className="secondary" disabled title="Buy seats first">
        Invite students
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        className="secondary"
        onClick={() => {
          setError("");
          setMessage("");
          form.current?.reset();
          dialog.current?.showModal();
        }}
      >
        Invite students
      </button>
      <Modal dialog={dialog} title="Invite a student">
        <form ref={form} className="grid gap-4" onSubmit={submit}>
          {targets.length > 1 ? (
            <div>
              <label htmlFor="invite-course">Course</label>
              <select id="invite-course" value={target?.poolId} onChange={(event) => setPoolId(event.target.value)}>
                {targets.map((item) => (
                  <option key={item.poolId} value={item.poolId}>
                    {item.courseTitle} ({item.seatsLeft} free)
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <p className="font-medium text-navy">{target.courseTitle}</p>
          )}
          <p className="text-sm text-ink/75">
            {target.seatsLeft} {target.seatsLeft === 1 ? "seat" : "seats"} free. Seats must be accepted by{" "}
            {new Date(target.holdUntil).toLocaleDateString("en-ZA", { day: "numeric", month: "short", year: "numeric" })}. Their{" "}
            {target.accessMonths}-month access starts when they accept.
          </p>
          <div>
            <label htmlFor="invite-student-name">Name</label>
            <input id="invite-student-name" name="name" required autoComplete="off" />
          </div>
          <div>
            <label htmlFor="invite-student-email">Email</label>
            <input id="invite-student-email" name="email" type="email" required autoComplete="off" />
          </div>
          <div className="flex items-start gap-2">
            <input id="invite-confirm-share" name="confirmShare" type="checkbox" required className="mt-1 h-4 w-4 shrink-0" />
            <label htmlFor="invite-confirm-share" className="m-0 text-sm font-normal">
              I confirm that our organisation may share this person&apos;s name and email with CDE Academy to give them this seat. They will be told
              who shared it, and that we will see their progress on this course.
            </label>
          </div>
          <div aria-live="polite" className="empty:hidden">
            {error ? <p className="field-error" role="alert">{error}</p> : message ? <p className="font-medium text-emerald-800" role="status">{message}</p> : null}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
              {message ? "Done" : "Cancel"}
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
