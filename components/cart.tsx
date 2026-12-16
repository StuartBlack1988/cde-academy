"use client";

import Link from "next/link";
import { useState } from "react";
import type { CartLineView, CartView } from "@/lib/commerce";
import { formatTime, rands } from "@/lib/format";
import { useConfirm } from "./confirm-dialog";
import { useSubmit } from "@/lib/use-submit";
import { goToPayfast } from "./pay-form";
import { FormStatus, Notice, Segmented, Toggle } from "./ui";

type Capacity = "organisation" | "personal";

const MONTH_CHOICES = Array.from({ length: 12 }, (_, i) => i + 1);

/** The cart: each line with its price, who it's invoiced to and what can be changed, then paying. */
export function CartScreen({
  cart,
  paid,
  cancelled,
  portals,
}: {
  cart: CartView;
  paid: boolean;
  cancelled: boolean;
  portals: string[];
}) {
  const [separate, setSeparate] = useState(true);
  const [capacity, setCapacity] = useState<Capacity>(cart.parties.organisation ? "organisation" : "personal");
  const choosing = cart.parties.both && separate;
  const open = cart.lines.filter((line) => !line.payment);
  const inPayment = cart.lines.length - open.length;
  const paying = choosing ? open.filter((line) => line.capacity === capacity) : open;
  const payCents = paying.reduce((sum, line) => sum + (line.amountCents ?? 0), 0);
  const blocked = paying.filter((line) => line.issue || line.amountCents === null);
  // A payment with a download needs the Digital content licence ticked.
  const needsLicence = paying.some((line) => line.lineType === "download");
  const [licence, setLicence] = useState(false);
  const orgName = cart.organisation?.name ?? "your organisation";
  const personName = cart.buyerName ?? "you";

  return (
    <div className="grid gap-6">
      {paid ? (
        <Notice tone="success">
          <p>
            Thank you, your payment was received. It can take a minute to set up what you bought.{" "}
            {portals.includes("student") ? <Link href="/student">Go to your courses</Link> : null}
            {portals.includes("student") && portals.includes("client") ? " or " : null}
            {portals.includes("client") ? <Link href="/client?tab=seats">go to your organisation&apos;s seats</Link> : null}
            {portals.length ? "." : null}
            {inPayment
              ? " Items marked as being paid for leave your cart once Payfast confirms the payment."
              : open.length
                ? " What's left in your cart is below."
                : null}
          </p>
        </Notice>
      ) : null}
      {cancelled ? <Notice>Payment cancelled. Your cart is as you left it.</Notice> : null}

      {cart.lines.length === 0 ? (
        <div className="card grid gap-3">
          <p>Your cart is empty.</p>
          <p>
            <Link href="/#courses">Browse the courses</Link>
          </p>
        </div>
      ) : (
        <>
          <section aria-labelledby="cart-items-heading" className="card grid gap-4">
            <h2 id="cart-items-heading" className="text-xl font-semibold text-navy">
              {cart.lines.length === 1 ? "1 item" : `${cart.lines.length} items`}
            </h2>
            <ul className="grid gap-3">
              {cart.lines.map((line) => (
                <CartLineItem
                  key={line.id}
                  line={line}
                  signedIn={cart.signedIn}
                  orgName={orgName}
                  personName={personName}
                  showBillTo={Boolean(cart.organisation) || cart.parties.organisation}
                  highlighted={choosing && !line.payment && line.capacity === capacity}
                />
              ))}
            </ul>
            {open.length ? (
              <dl className="grid gap-1 border-t border-line pt-3 text-right">
                {cart.parties.both ? (
                  <>
                    <Total label={`Invoiced to ${orgName}`} cents={cart.totals.organisationCents} />
                    <Total label={`Invoiced to ${personName}`} cents={cart.totals.personalCents} />
                  </>
                ) : null}
                <Total label={inPayment ? "Left to pay" : "Total"} cents={cart.totals.totalCents} strong />
              </dl>
            ) : null}
          </section>

          <section aria-labelledby="pay-heading" className="card grid gap-4">
            <h2 id="pay-heading" className="text-xl font-semibold text-navy">
              Pay
            </h2>
            {!cart.signedIn ? (
              <p>
                <Link href="/login?next=/cart" className="btn no-underline">
                  Log in to pay
                </Link>{" "}
                Your cart is kept when you log in. New here? <Link href="/register">Register</Link> first.
              </p>
            ) : !cart.emailConfirmed ? (
              <Notice tone="error">Confirm your email before paying. Use the link we sent you.</Notice>
            ) : (
              <>
                {cart.parties.both ? (
                  <div className="grid gap-4">
                    <Toggle
                      checked={separate}
                      onChange={setSeparate}
                      label="Separate payments"
                      hint={
                        separate
                          ? `Pay for ${orgName}'s items and your own in two payments.`
                          : `Pay for everything at once. You still get one invoice for ${orgName} and one for yourself.`
                      }
                    />
                    {separate ? (
                      <Segmented
                        legend="Check out as"
                        showLegend
                        name="capacity"
                        value={capacity}
                        onChange={setCapacity}
                        options={[
                          { value: "organisation", label: `${orgName} (organisation)` },
                          { value: "personal", label: `${personName} (personal)` },
                        ]}
                      />
                    ) : null}
                  </div>
                ) : null}
                {inPayment && open.length === 0 ? (
                  <Notice>A payment for everything in your cart is in progress. It leaves your cart once Payfast confirms it.</Notice>
                ) : null}
                {blocked.length ? (
                  <Notice tone="error">
                    Change or remove {blocked.length === 1 ? "the item" : "the items"} marked above before paying.
                  </Notice>
                ) : null}
                {needsLicence ? (
                  <div className="flex items-start gap-2">
                    <input
                      id="cart-licence"
                      type="checkbox"
                      checked={licence}
                      onChange={(event) => setLicence(event.target.checked)}
                      className="mt-1 h-4 w-4 shrink-0"
                    />
                    <label htmlFor="cart-licence" className="m-0 font-normal">
                      I accept the{" "}
                      <Link href="/terms#licence" target="_blank" rel="noopener">
                        Digital content licence
                        <span className="sr-only"> (opens in a new tab)</span>
                      </Link>
                      , and understand a download can&rsquo;t be refunded once I&rsquo;ve downloaded it.
                    </label>
                  </div>
                ) : null}
                <PayCart
                  separate={separate}
                  capacity={capacity}
                  licence={needsLicence && licence}
                  disabled={blocked.length > 0 || paying.length === 0 || (needsLicence && !licence)}
                  label={`Pay ${rands(payCents)}${choosing ? ` for ${capacity === "organisation" ? orgName : "yourself"}` : ""}`}
                />
                <p className="text-sm text-ink/70">You pay securely with Payfast. Invoices are emailed once the payment is confirmed.</p>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Total({ label, cents, strong = false }: { label: string; cents: number; strong?: boolean }) {
  return (
    <div className={`flex justify-end gap-4 ${strong ? "text-lg font-semibold text-navy" : "text-sm"}`}>
      <dt>{label}</dt>
      <dd className="min-w-28 tabular-nums">{rands(cents)}</dd>
    </div>
  );
}

function CartLineItem({
  line,
  signedIn,
  orgName,
  personName,
  showBillTo,
  highlighted,
}: {
  line: CartLineView;
  signedIn: boolean;
  orgName: string;
  personName: string;
  showBillTo: boolean;
  highlighted: boolean;
}) {
  const { post, busy, error } = useSubmit();
  const { confirm, dialog } = useConfirm();
  const [quantity, setQuantity] = useState(String(line.quantity));
  const update = (change: Record<string, unknown>) => post("/api/cart", { action: "update", id: line.id, ...change }, { refresh: true });
  const organisationLine = line.lineType === "seats" || line.lineType === "org_extension" || line.lineType === "hold_extension";
  const extension = line.lineType === "individual_extension" || line.lineType === "org_extension";

  return (
    <li
      className={`grid gap-3 rounded-xl border p-4 ${highlighted ? "border-navy bg-mist/60" : "border-line"} ${line.issue ? "border-red-300" : ""}`}
      aria-busy={busy}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <p className="font-semibold text-navy">
            {line.href ? <Link href={line.href}>{line.title}</Link> : line.title}
          </p>
          {line.detail ? <p className="text-sm text-ink/80">{line.detail}</p> : null}
          {line.lapsedFeeCents ? <p className="text-sm text-ink/80">Includes {rands(line.lapsedFeeCents)} admin fee for access that has ended.</p> : null}
        </div>
        <p className="text-lg font-semibold tabular-nums text-navy">{line.amountCents === null ? "—" : rands(line.amountCents)}</p>
      </div>

      {line.issue ? <Notice tone="error">{line.issue}</Notice> : null}

      {line.payment ? (
        <div className="grid gap-2">
          <Notice>Being paid for. This leaves your cart once Payfast confirms the payment.</Notice>
          <p className="text-sm text-ink/80">
            Left Payfast without paying? It can be paid for again from {formatTime(line.payment.until)}, or{" "}
            <button
              type="button"
              className="border-0 bg-transparent p-0 font-semibold text-navy underline shadow-none hover:bg-transparent"
              disabled={busy}
              onClick={async () => {
                const ok = await confirm({
                  title: "Pay for this again?",
                  body: "Only if you left Payfast without paying. Everything in that payment goes back in your cart, and if it did go through, paying again charges you twice.",
                  confirmLabel: "I didn't pay, put it back",
                });
                if (ok) await post("/api/cart", { action: "release", checkoutId: line.payment!.checkoutId }, { refresh: true });
              }}
            >
              put it back in your cart now
            </button>
            .
          </p>
          {dialog}
          <FormStatus error={error} className="text-sm" />
        </div>
      ) : (
      <>
      {line.canBillToSelf ? (
        <p>
          <button type="button" className="secondary" disabled={busy} onClick={() => void update({ billTo: "personal" })}>
            Invoice it to me instead
          </button>
        </p>
      ) : null}

      <div className="flex flex-wrap items-end gap-4">
        {signedIn && line.lineType === "seats" ? (
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const value = Number(quantity);
              if (Number.isInteger(value) && value > 0 && value !== line.quantity) void update({ quantity: value });
            }}
          >
            <div>
              <label htmlFor={`seats-${line.id}`}>Seats</label>
              <input
                id={`seats-${line.id}`}
                type="number"
                inputMode="numeric"
                min={1}
                max={1000}
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                className="w-28"
              />
            </div>
            <button type="submit" className="secondary" disabled={busy || Number(quantity) === line.quantity}>
              Update
            </button>
          </form>
        ) : null}
        {signedIn && extension ? (
          <div>
            <label htmlFor={`months-${line.id}`}>Months</label>
            <select
              id={`months-${line.id}`}
              value={line.months ?? 1}
              disabled={busy}
              onChange={(event) => void update({ months: Number(event.target.value) })}
            >
              {MONTH_CHOICES.map((months) => (
                <option key={months} value={months}>
                  {months} {months === 1 ? "month" : "months"}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {line.canChangeBillTo ? (
          <Segmented
            legend={`Invoice ${line.title} to`}
            name={`bill-to-${line.id}`}
            value={line.capacity}
            onChange={(value) => void update({ billTo: value })}
            options={[
              { value: "organisation", label: orgName },
              { value: "personal", label: personName },
            ]}
          />
        ) : showBillTo ? (
          <p className="text-sm text-ink/80">Invoiced to {organisationLine || line.capacity === "organisation" ? orgName : personName}</p>
        ) : null}
        <button
          type="button"
          className="secondary ml-auto"
          disabled={busy}
          aria-label={`Remove ${line.title} from your cart`}
          onClick={() => void post("/api/cart", { action: "remove", id: line.id }, { refresh: true })}
        >
          Remove
        </button>
      </div>
      <FormStatus error={error} className="text-sm" />
      </>
      )}
    </li>
  );
}

function PayCart({
  separate,
  capacity,
  licence,
  disabled,
  label,
}: {
  separate: boolean;
  capacity: Capacity;
  licence: boolean;
  disabled: boolean;
  label: string;
}) {
  const { post, busy, error } = useSubmit();
  return (
    <div className="grid gap-2">
      <button
        type="button"
        className="justify-self-start"
        disabled={disabled || busy}
        aria-busy={busy}
        onClick={async () => {
          const result = await post<{ free: boolean; url?: string; fields?: Record<string, string> }>(
            "/api/cart",
            { action: "checkout", separate, capacity, licence },
            { leaving: true },
          );
          if (!result) return;
          if (result.free) window.location.assign("/cart?paid=1");
          else if (result.url && result.fields) goToPayfast({ url: result.url, fields: result.fields });
        }}
      >
        {busy ? "Opening Payfast…" : label}
      </button>
      <FormStatus error={error} />
    </div>
  );
}
