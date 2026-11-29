import { after, NextResponse } from "next/server";
import { handleItn, processQueues } from "@/lib/commerce";

export async function POST(request: Request) {
  const raw = await request.text();
  try {
    await handleItn(raw);
    after(() => {
      void processQueues();
    });
    return new NextResponse("OK", { status: 200 });
  } catch (error) {
    console.error("Payfast ITN rejected", error instanceof Error ? error.message : error);
    return new NextResponse("Invalid", { status: 400 });
  }
}
