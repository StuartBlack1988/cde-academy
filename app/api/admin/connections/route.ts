import { NextResponse } from "next/server";
import { checkConnections } from "@/lib/connections";
import { jsonError, limit, viewer } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Live status of each outside service, for the admin Connections tab. */
export async function GET(request: Request) {
  try {
    const blocked = await limit(request, "admin-connections", 30);
    if (blocked) return blocked;
    const user = await viewer();
    if (!user?.roles.includes("admin")) throw new Error("Admins only");
    return NextResponse.json({ connections: await checkConnections() }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonError(error);
  }
}
