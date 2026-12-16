import { NextResponse } from "next/server";
import { z } from "zod";
import { downloadLink } from "@/lib/commerce";
import { clientIp, jsonError, limitBy, viewer } from "@/lib/http";

// Anyone signed in: a link to their own copy of a download they own. Making a missing copy
// again stamps the whole PDF, so allow it time.
export const maxDuration = 60;

const bodySchema = z.object({ action: z.literal("download"), id: z.string().uuid() });

export async function POST(request: Request) {
  try {
    const user = await viewer();
    if (!user) return NextResponse.json({ error: "Log in to download." }, { status: 401 });
    // Per account: generous for real use, short of scripting the whole Library.
    const blocked = await limitBy(`library:${user.id}`, 30);
    if (blocked) return blocked;
    const body = bodySchema.parse(await request.json());
    return NextResponse.json({ url: await downloadLink(user, body.id, clientIp(request)) });
  } catch (error) {
    return jsonError(error);
  }
}
