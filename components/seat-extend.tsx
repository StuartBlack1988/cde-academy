"use client";

import { useState } from "react";
import { PayButton } from "./pay-form";
import { rands } from "@/lib/format";

const choices = [1, 2, 3, 6, 12];

/** Inline "choose months, pay with PayFast" control for a seat row. */
export function ExtendPay({
  id,
  learner,
  endpoint,
  body,
  monthPriceCents,
  defaultMonths = 1,
  align = "end",
}: {
  id: string;
  learner: string;
  endpoint: string;
  /** Everything the endpoint needs except `months`. */
  body: Record<string, unknown>;
  monthPriceCents: number;
  /** The course's additional months, picked first. */
  defaultMonths?: number;
  /** "end" for table rows, "start" inside cards. */
  align?: "start" | "end";
}) {
  const [months, setMonths] = useState(defaultMonths);
  const options = choices.includes(defaultMonths) ? choices : [...choices, defaultMonths].sort((a, b) => a - b);
  const selectId = `extend-${id}`;
  const total = rands(monthPriceCents * months);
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
      <PayButton label={`Extend · ${total}`} accessibleLabel={`Extend access for ${learner} by ${months} ${months === 1 ? "month" : "months"}, ${total}`} endpoint={endpoint} body={{ ...body, months }} variant="secondary" />
    </div>
  );
}
