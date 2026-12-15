import { NextResponse } from "next/server";
import { processQueues } from "@/lib/commerce";
import { checkCrudHealth } from "@/lib/crud";
import { admin } from "@/lib/db";
import { appOrigin, cronAuthorized } from "@/lib/http";
import { forLog } from "@/lib/errors";
import { purgeExpiredData } from "@/lib/purge";

export const maxDuration = 300;

export async function GET(request: Request) {
  if (!cronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  await processQueues();
  // Rate-limit windows that have ended.
  const { error } = await admin().from("rate_limits").delete().lt("reset_at", new Date().toISOString());
  if (error) console.error("Rate limit cleanup failed", error.message);
  // Removes personal information past its retention period (lib/retention.ts).
  await purgeExpiredData().catch((error) => console.error("Retention clean-up failed", forLog(error)));
  // Flags a nightly sync that timed out or never ran, and emails the admins.
  await checkCrudHealth(appOrigin(request)).catch((error) => console.error("CRUD health check failed", forLog(error)));
  return NextResponse.json({ ok: true });
}
