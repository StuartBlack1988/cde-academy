import { NextResponse } from "next/server";
import { assertRole } from "@/lib/commerce";
import { jsonError, viewer } from "@/lib/http";
import { sourcesReport } from "@/lib/referrals";

export const dynamic = "force-dynamic";

const day = /^\d{4}-\d{2}-\d{2}$/;
const cell = (value: string | number) => {
  const text = String(value);
  // Quote everything, and stop a spreadsheet treating text as a formula.
  return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};

/** The Sources report as a CSV download: one row per answer, then the free-text details. */
export async function GET(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    assertRole(user, "admin");
    const params = new URL(request.url).searchParams;
    const from = params.get("from") ?? "";
    const to = params.get("to") ?? "";
    if (!day.test(from) || !day.test(to)) throw new Error("Choose a date range.");
    const report = await sourcesReport(from, to);
    const lines = [
      ["Answer", "Signups", "Paying customers", "Paid less refunds (R)", "Completed a course"].map(cell).join(","),
      ...report.rows.map((row) =>
        [row.label + (row.removed ? " (no longer offered)" : ""), row.signups, row.customers, (row.revenueCents / 100).toFixed(2), row.completers].map(cell).join(","),
      ),
      "",
      ["Answer", "What they wrote", "Date"].map(cell).join(","),
      ...report.details.map((item) => [item.label, item.detail, item.at.slice(0, 10)].map(cell).join(",")),
    ];
    return new NextResponse(`﻿${lines.join("\r\n")}\r\n`, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="how-people-heard-${from}-to-${to}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
