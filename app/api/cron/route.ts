import { NextResponse } from "next/server";
import { processQueues } from "@/lib/commerce";
import { checkCrudHealth } from "@/lib/crud";

export const maxDuration = 300;

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  if (!secret || header !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  await processQueues();
  // Flags a nightly sync that timed out or never ran, and emails the admins.
  await checkCrudHealth(new URL(request.url).origin).catch((error) => console.error("CRUD health check failed", error));
  return NextResponse.json({ ok: true });
}
