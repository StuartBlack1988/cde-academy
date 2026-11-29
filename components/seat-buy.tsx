"use client";

import { useState } from "react";
import { PayButton } from "./pay-form";

export function SeatBuy({ slug, priceLabel }: { slug: string; priceLabel: string }) {
  const [quantity, setQuantity] = useState(1);
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div>
        <label htmlFor={`qty-${slug}`}>Number of seats</label>
        <input
          id={`qty-${slug}`}
          type="number"
          min={1}
          value={quantity}
          onChange={(event) => setQuantity(Number(event.target.value))}
        />
      </div>
      <PayButton
        label={`Pay ${priceLabel} each`}
        endpoint="/api/client"
        body={{ action: "buy-seats", courseSlug: slug, quantity }}
      />
    </div>
  );
}
