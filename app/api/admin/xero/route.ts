import { NextResponse } from "next/server";
import { exchangeXeroCode } from "@/lib/xero";
import { viewer } from "@/lib/http";

export async function GET(request: Request) {
  const user = await viewer();
  if (!user?.roles.includes("admin")) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const redirectUri = `${url.origin}/api/admin/xero`;
  if (!code) {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: process.env.XERO_CLIENT_ID ?? "",
      redirect_uri: redirectUri,
      scope: "offline_access accounting.transactions accounting.contacts accounting.settings",
    });
    return NextResponse.redirect(`https://login.xero.com/identity/connect/authorize?${params}`);
  }
  await exchangeXeroCode(code, redirectUri);
  return NextResponse.redirect(new URL("/admin?tab=connections&xero=connected", request.url));
}
