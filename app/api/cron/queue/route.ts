import { NextResponse } from "next/server";
import { processQueues } from "@/lib/commerce";
import { cronAuthorized } from "@/lib/http";

// The worker's lock lease (QUEUE_LEASE_SECONDS) matches this, so a run that is cut off
// frees the lock before the next one.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Background worker, meant to be called every 10 minutes with `Authorization: Bearer $CRON_SECRET`:
 * provisions and invoices paid orders whose Payfast notification run didn't finish, and retries
 * failed steps when they are due. Vercel's Hobby plan only allows daily crons, so this is called
 * by a scheduler outside vercel.json. The daily /api/cron also runs the worker.
 */
export async function GET(request: Request) {
  if (!cronAuthorized(request)) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  await processQueues();
  return NextResponse.json({ ok: true });
}
