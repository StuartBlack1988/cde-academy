"use client";

import { useState } from "react";
import { AddToCartButton, type CourseLineRequest } from "./pay-form";
import { nextEndDate } from "@/lib/access";
import { formatDate, rands } from "@/lib/format";

const choices = [1, 2, 3, 6, 12];

/**
 * Inline "choose months, add to cart" control for a seat row. Running access moves on from its
 * end date; lapsed access restarts from today and adds the lapsed extension admin fee. The new end
 * date (and any fee) is shown before paying.
 */
export function ExtendPay({
  id,
  learner,
  line,
  monthPriceCents,
  lapsedFeeCents,
  defaultMonths = 1,
  endsAt,
  align = "end",
}: {
  id: string;
  learner: string;
  /** The extension to add; the months chosen here replace its `months`. */
  line: CourseLineRequest;
  monthPriceCents: number;
  /** Added once when access has already ended (the lapsed extension admin fee). */
  lapsedFeeCents: number;
  /** The course's additional months, picked first. */
  defaultMonths?: number;
  /** When access ends (or ended): the extension counts on from this date. */
  endsAt: string;
  /** "end" for table rows, "start" inside cards. */
  align?: "start" | "end";
}) {
  const options = choices.includes(defaultMonths) ? choices : [...choices, defaultMonths].sort((a, b) => a - b);
  const [months, setMonths] = useState(defaultMonths);
  const newEnd = formatDate(nextEndDate(new Date(endsAt), months, new Date()));
  const selectId = `extend-${id}`;
  const lapsed = new Date(endsAt).getTime() <= Date.now();
  const fee = lapsed ? lapsedFeeCents : 0;
  const total = rands(monthPriceCents * months + fee);
  return (
    <div className={`flex flex-wrap items-start gap-2 ${align === "end" ? "justify-end" : "justify-start"}`}>
      <label htmlFor={selectId} className="sr-only">
        Extension length for {learner}
      </label>
      <select id={selectId} className="w-auto py-1.5 text-sm" value={months} onChange={(event) => setMonths(Number(event.target.value))}>
        {options.map((count) => (
          <option key={count} value={count}>
            {count} {count === 1 ? "month" : "months"}
          </option>
        ))}
      </select>
      <AddToCartButton
        label={`Add extension · ${total}`}
        accessibleLabel={`Add to cart: extend access for ${learner} by ${months} ${months === 1 ? "month" : "months"}, to ${newEnd}, ${total}`}
        line={{ ...line, months }}
        variant="secondary"
      />
      <p className={`basis-full text-xs text-ink/70 ${align === "end" ? "text-right" : ""}`}>
        New end date {newEnd}
        {fee ? ` · includes a ${rands(fee)} admin fee because access has ended` : ""}
      </p>
    </div>
  );
}
