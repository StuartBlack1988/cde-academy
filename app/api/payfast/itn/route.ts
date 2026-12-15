import { after, NextResponse } from "next/server";
import { handleItn, processQueues } from "@/lib/commerce";
import { forLog } from "@/lib/errors";

// The worker runs after the response (after()); this is how long it may take. The queue cron
// picks up anything a run that was cut off left behind.
export const maxDuration = 300;

export async function POST(request: Request) {
  const raw = await request.text();
  try {
    await handleItn(raw);
    // Return the promise so the platform keeps the function alive until the run ends.
    after(() => processQueues().catch((error) => console.error("Queue run after Payfast ITN failed", forLog(error))));
    return new NextResponse("OK", { status: 200 });
  } catch (error) {
    console.error("Payfast ITN rejected", error instanceof Error ? error.message : error);
    return new NextResponse("Invalid", { status: 400 });
  }
}
