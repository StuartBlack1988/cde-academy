import { NextResponse } from "next/server";
import { admin, logIfFailed } from "@/lib/db";
import { jsonError, limitBy, viewer } from "@/lib/http";
import { personalDataFile } from "@/lib/subject-access";

export const dynamic = "force-dynamic";

/** The signed-in person's own data as a JSON download (POPIA s 23), from their profile. */
export async function GET() {
  const user = await viewer();
  if (!user) return NextResponse.json({ error: "Sign in required" }, { status: 401 });
  const blocked = await limitBy(`export:${user.id}`, 5, 60 * 60 * 1000);
  if (blocked) return blocked;
  try {
    const file = await personalDataFile(user.id);
    await logIfFailed(admin().from("audit_log").insert({ actor_id: user.id, action: "data_exported", detail: { userId: user.id } }), "Audit log");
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
