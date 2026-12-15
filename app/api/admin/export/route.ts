import { NextResponse } from "next/server";
import { z } from "zod";
import { assertRole } from "@/lib/commerce";
import { admin, logIfFailed } from "@/lib/db";
import { jsonError, viewer } from "@/lib/http";
import { personalDataFile } from "@/lib/subject-access";

export const dynamic = "force-dynamic";

/** An admin downloads everything held about one person, to answer their access request (POPIA s 23). */
export async function GET(request: Request) {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  try {
    assertRole(user, "admin");
    const userId = z.string().uuid("Choose a person").parse(new URL(request.url).searchParams.get("userId"));
    const file = await personalDataFile(userId);
    await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "data_exported", detail: { userId } }), "Audit log");
    return new NextResponse(file.body, {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
