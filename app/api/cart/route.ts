import { after, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";
import {
  addToCart,
  addToGuestCart,
  cartCount,
  checkoutCart,
  courseIdForSlug,
  GUEST_CART_COOKIE,
  guestCartCookie,
  guestCartIds,
  processQueues,
  releasePayment,
  removeFromCart,
  updateCartLine,
} from "@/lib/commerce";
import { admin } from "@/lib/db";
import { forLog } from "@/lib/errors";
import { appOrigin, jsonError, limit, viewer } from "@/lib/http";

// Public, so a signed-out visitor can put courses and downloads in their cart (a signed cookie);
// everything else needs them to log in.
export const maxDuration = 300;

const lineType = z.enum(["enrolment", "seats", "individual_extension", "org_extension", "hold_extension", "download"]);
const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    lineType,
    courseId: z.string().uuid().optional(),
    courseSlug: z.string().min(1).max(200).optional(),
    /** A download's product. */
    productId: z.string().uuid().optional(),
    quantity: z.number().int().positive().max(1000).optional(),
    months: z.number().int().positive().max(24).optional(),
    enrolmentIds: z.array(z.string().uuid()).max(500).optional(),
    holdAction: z.enum(["extend", "reinstate"]).optional(),
  }),
  z.object({
    action: z.literal("update"),
    id: z.string().uuid(),
    quantity: z.number().int().positive().max(1000).optional(),
    months: z.number().int().positive().max(24).optional(),
    billTo: z.enum(["organisation", "personal"]).optional(),
  }),
  z.object({ action: z.literal("remove"), id: z.string().uuid() }),
  z.object({ action: z.literal("release"), checkoutId: z.string().uuid() }),
  z.object({
    action: z.literal("checkout"),
    separate: z.boolean().default(true),
    capacity: z.enum(["organisation", "personal"]).default("organisation"),
    // The Digital content licence tick, needed when the payment includes a download.
    licence: z.boolean().default(false),
  }),
]);

const COOKIE_OPTIONS = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: 60 * 60 * 24 * 90 };

export async function POST(request: Request) {
  const blocked = await limit(request, "cart", 60);
  if (blocked) return blocked;
  try {
    const parsed = bodySchema.parse(await request.json());
    const body =
      parsed.action === "add" && parsed.lineType !== "download" ? { ...parsed, courseId: parsed.courseId ?? (await courseIdForSlug(parsed.courseSlug)) } : parsed;
    const user = await viewer();
    const jar = await cookies();
    const guestCookie = jar.get(GUEST_CART_COOKIE)?.value;

    if (!user) {
      // Signed out: courses to enrol on and downloads only, kept in the cookie until they log in.
      if (body.action === "add" && body.lineType === "download") {
        const { data: product } = body.productId
          ? await admin().from("products").select("id, active, price_cents").eq("id", body.productId).eq("kind", "download").maybeSingle()
          : { data: null };
        if (!product || !product.active || product.price_cents === null) throw new Error("This download isn't available to buy.");
        const next = addToGuestCart(guestCartIds(guestCookie), product.id);
        const response = NextResponse.json({ count: next.length, message: "Added to your cart." });
        response.cookies.set(GUEST_CART_COOKIE, guestCartCookie(next), COOKIE_OPTIONS);
        return response;
      }
      if (body.action === "add" && body.lineType === "enrolment") {
        if (!body.courseId) throw new Error("Choose a course.");
        const { data: product } = await admin().from("products").select("id, courses!inner(published)").eq("course_id", body.courseId).maybeSingle();
        if (!product || !(product.courses as unknown as { published: boolean }).published) throw new Error("This course isn't available to buy.");
        const next = addToGuestCart(guestCartIds(guestCookie), product.id);
        const response = NextResponse.json({ count: next.length, message: "Added to your cart." });
        response.cookies.set(GUEST_CART_COOKIE, guestCartCookie(next), COOKIE_OPTIONS);
        return response;
      }
      if (body.action === "remove") {
        const next = guestCartIds(guestCookie).filter((id) => id !== body.id);
        const response = NextResponse.json({ count: next.length });
        response.cookies.set(GUEST_CART_COOKIE, guestCartCookie(next), COOKIE_OPTIONS);
        return response;
      }
      return NextResponse.json({ error: "Log in to do that." }, { status: 401 });
    }

    switch (body.action) {
      case "add": {
        const count = await addToCart(user, {
          lineType: body.lineType,
          courseId: body.courseId,
          productId: body.productId,
          quantity: body.quantity,
          months: body.months,
          enrolmentIds: body.enrolmentIds,
          holdAction: body.holdAction,
        });
        return NextResponse.json({ count, message: "Added to your cart." });
      }
      case "update":
        await updateCartLine(user, body.id, { quantity: body.quantity, months: body.months, billTo: body.billTo });
        return NextResponse.json({ ok: true });
      case "remove":
        await removeFromCart(user, body.id);
        return NextResponse.json({ count: await cartCount(user, undefined) });
      case "release":
        await releasePayment(user, body.checkoutId);
        return NextResponse.json({ ok: true });
      case "checkout": {
        const blockedPay = await limit(request, "checkout", 20);
        if (blockedPay) return blockedPay;
        const result = await checkoutCart(user, { separate: body.separate, capacity: body.capacity, licence: body.licence }, appOrigin(request));
        // A free checkout is paid already: set it up now rather than on the next worker run.
        if (result.free) after(() => processQueues().catch((error) => console.error("Queue run after a free checkout failed", forLog(error))));
        return NextResponse.json(result);
      }
    }
  } catch (error) {
    return jsonError(error);
  }
}
