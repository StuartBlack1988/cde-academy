import { NextResponse } from "next/server";
import { previewTalentSync, runTalentSync } from "@/lib/crud";

// One TalentLMS call per course keeps this well inside the limit; a run that is
// still cut off shows as "Timed out" and the 03:00 UTC cron emails the admins.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** Nightly TalentLMS sync, called by Vercel cron at 22:00 UTC (midnight SAST). `?dryRun=1` only reports. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  if (!secret || header !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  const url = new URL(request.url);
  try {
    if (url.searchParams.get("dryRun") === "1") {
      return NextResponse.json({ ok: true, dryRun: true, courses: await previewTalentSync() });
    }
    const result = await runTalentSync("cron", url.origin);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    // Only reached when the run could not even be started (e.g. one is already going).
    return NextResponse.json({ error: error instanceof Error ? error.message : "Sync failed" }, { status: 409 });
  }
}
