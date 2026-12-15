import { NextResponse } from "next/server";
import { assertRole, clientReport } from "@/lib/commerce";
import { jsonError, viewer } from "@/lib/http";
import { progressReportPdf } from "@/lib/report-pdf";
import { admin, logIfFailed } from "@/lib/db";

export const dynamic = "force-dynamic";

/** The organisation's learner progress report as a PDF download. */
export async function GET() {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    assertRole(user, "client");
    const report = await clientReport(user);
    const pdf = progressReportPdf(report);
    // Learners' progress leaves the site in this file, so each download is recorded.
    await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "progress_report_downloaded", detail: { organisationId: user.organisationId, learners: report.rows.length } }), "Audit log");
    const day = report.generatedAt.slice(0, 10);
    return new NextResponse(Buffer.from(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="learner-progress-${day}.pdf"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
