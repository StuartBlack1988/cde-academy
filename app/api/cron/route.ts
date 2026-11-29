import { NextResponse } from "next/server";
import { processQueues } from "@/lib/commerce";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization");
  if (!secret || header !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorised" }, { status: 401 });
  }
  await processQueues();
  return NextResponse.json({ ok: true });
}
