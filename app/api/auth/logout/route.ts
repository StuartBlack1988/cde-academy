import { NextResponse } from "next/server";
import { authClient } from "@/lib/supabase/server";

export async function POST() {
  const supabase = await authClient();
  await supabase.auth.signOut();
  const response = NextResponse.json({ ok: true });
  response.cookies.delete("cde_active");
  return response;
}
