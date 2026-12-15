import { NextResponse } from "next/server";
import { z } from "zod";
import { invoiceForViewer } from "@/lib/commerce";
import { limit, viewer } from "@/lib/http";
import { xeroOnlineInvoiceUrl } from "@/lib/xero";
import { forLog } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** "View invoice" on a Billing tab: sends the signed-in payer (or their organisation's admin) to Xero's online invoice. */
export async function GET(request: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const blocked = await limit(request, "billing-invoice", 30);
  if (blocked) return blocked;
  const user = await viewer();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));
  const { orderId } = await params;
  const back = new URL(request.headers.get("referer") ?? "/", request.url);
  try {
    const id = z.string().uuid().parse(orderId);
    const invoiceId = await invoiceForViewer(user, id);
    let url: string;
    try {
      url = await xeroOnlineInvoiceUrl(invoiceId);
    } catch (xeroError) {
      console.error("View invoice: Xero failed", forLog(xeroError));
      throw new Error("The invoice couldn't be opened right now. Please try again later, or ask us to email it to you.");
    }
    return NextResponse.redirect(url);
  } catch (error) {
    // Back to the page they came from (same site only), with a message.
    const target = back.origin === new URL(request.url).origin ? back : new URL("/", request.url);
    target.searchParams.set("invoiceError", error instanceof z.ZodError ? "That invoice link isn't valid." : error instanceof Error ? error.message : "The invoice couldn't be opened.");
    return NextResponse.redirect(target);
  }
}
