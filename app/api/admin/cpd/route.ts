import { NextResponse } from "next/server";
import { z } from "zod";
import { assertRole } from "@/lib/commerce";
import { cpdCompletions, cpdCsv } from "@/lib/cpd";
import { admin, logIfFailed } from "@/lib/db";
import { jsonError, viewer } from "@/lib/http";

export const dynamic = "force-dynamic";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the dates");

/** CPD completions with registration numbers as CSV, for the weekly HPCSA submission. */
export async function GET(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    assertRole(user, "admin");
    const params = new URL(request.url).searchParams;
    const from = day.parse(params.get("from"));
    const to = day.parse(params.get("to"));
    const rows = await cpdCompletions(from <= to ? from : to, from <= to ? to : from);
    await logIfFailed(
      admin().from("audit_log").insert({ actor_id: user.id, action: "cpd_report_downloaded", detail: { from, to, rows: rows.length } }),
      "Audit log",
    );
    return new NextResponse(cpdCsv(rows), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="cpd-completions-${from}-to-${to}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
