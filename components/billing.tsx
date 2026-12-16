import { formatDate, rands } from "@/lib/format";
import { Badge, StatusBadge, TableWrap } from "@/components/ui";
import type { BillingRow } from "@/lib/commerce";


/** Payments and refunds in one table, the same in the organisation and student portals. */
export function BillingTable({ rows, emptyText }: { rows: BillingRow[]; emptyText: string }) {
  const paid = rows.filter((row) => row.kind === "order" && row.status === "paid").reduce((sum, row) => sum + row.amountCents, 0);
  const refunded = rows.filter((row) => row.kind === "refund" && row.status === "processed").reduce((sum, row) => sum - row.amountCents, 0);
  if (rows.length === 0) return <p>{emptyText}</p>;
  return (
    <div className="grid gap-4">
      <dl className="grid gap-3 sm:grid-cols-3">
        <Stat label="Paid" value={rands(paid)} />
        <Stat label="Refunded to you" value={rands(refunded)} />
        <Stat label="Net" value={rands(paid - refunded)} />
      </dl>
      <TableWrap label="Billing history">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>What for</th>
              <th className="num">Amount</th>
              <th>Status</th>
              <th>Set up</th>
              <th>Invoice</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.kind}-${row.id}`}>
                <td className="whitespace-nowrap">{formatDate(row.date)}</td>
                <td className="min-w-56 !whitespace-normal">
                  <span className="block font-semibold text-navy">{row.title}</span>
                  <span className="block text-sm text-ink/75">{row.courseTitle}</span>
                  {row.orderNumber ? <span className="block text-xs text-ink/70">Order {row.orderNumber}</span> : null}
                </td>
                <td className={`num whitespace-nowrap ${row.amountCents < 0 ? "text-emerald-800" : ""}`}>
                  {row.amountCents < 0 ? `−${rands(-row.amountCents)}` : rands(row.amountCents)}
                </td>
                <td>
                  {row.kind === "order" && row.status === "pending" ? (
                    <Badge tone="warning">Awaiting payment</Badge>
                  ) : (
                    <StatusBadge status={row.status} prefix={row.kind === "refund" ? "Refund" : "Payment"} />
                  )}
                </td>
                <td>
                  <Fulfilment row={row} />
                </td>
                <td>
                  {row.invoiceStatus === "ready" && row.invoiceOrderId ? (
                    <a className="btn secondary whitespace-nowrap px-3 py-1 text-sm no-underline" href={`/api/billing/invoice/${row.invoiceOrderId}`} target="_blank" rel="noopener">
                      View invoice<span className="sr-only"> for {row.title}, {formatDate(row.date)} (opens in a new tab)</span>
                    </a>
                  ) : row.invoiceStatus === "preparing" ? (
                    <span className="text-sm text-ink/70">Being prepared</span>
                  ) : row.kind === "refund" && row.status === "processed" ? (
                    <span className="text-sm text-ink/70">{row.fulfilment === "done" ? "Credit note issued" : "Credit note being prepared"}</span>
                  ) : (
                    <span className="text-ink/75">—</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </div>
  );
}

function Fulfilment({ row }: { row: BillingRow }) {
  if (row.kind === "refund") {
    return row.status === "processed" ? <Badge tone="success">Paid back</Badge> : <span className="text-ink/75">—</span>;
  }
  if (row.fulfilment === "done") return <Badge tone="success">Done</Badge>;
  if (row.fulfilment === "in_progress") return <Badge tone="info">Being set up</Badge>;
  if (row.fulfilment === "failed") return <Badge tone="warning">Delayed, we&apos;re on it</Badge>;
  return <span className="text-ink/75">—</span>;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-paper px-4 py-3">
      <dt className="text-sm font-semibold text-ink/75">{label}</dt>
      <dd className="text-2xl font-semibold text-navy tabular-nums">{value}</dd>
    </div>
  );
}
