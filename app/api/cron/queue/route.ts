import { NextResponse } from "next/server";
import { processQueues } from "@/lib/commerce";
import { admin, isSupabaseConfigured } from "@/lib/db";
import { cronAuthorized } from "@/lib/http";

// The worker's lock lease (QUEUE_LEASE_SECONDS) matches this, so a run that is cut off
// frees the lock before the next one.
export const maxDuration = 300;
export const dynamic = "force-dynamic";

/**
 * Background worker, called every 10 minutes by pg_cron in Supabase (migration 021), because
 * Vercel's Hobby plan only allows daily crons. It provisions and invoices paid orders whose
 * Payfast notification run didn't finish, and retries failed steps when they are due.
 * The daily Vercel cron /api/cron also runs the worker.
 */
export async function GET(request: Request) {
  if (!cronAuthorized(request) && !(await scheduleTokenValid(request))) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  await processQueues();
  return NextResponse.json({ ok: true });
}

/** pg_cron's token: generated in and checked by the database, so it is never in the app's settings. */
async function scheduleTokenValid(request: Request): Promise<boolean> {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ") || !isSupabaseConfigured()) return false;
  const { data, error } = await admin().rpc("queue_cron_token_ok", { p_token: header.slice("Bearer ".length) });
  if (error) console.error("Queue cron token check failed", error.message);
  return !error && data === true;
}
