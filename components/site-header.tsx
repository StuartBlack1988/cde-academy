import { cookies } from "next/headers";
import { cartCount, GUEST_CART_COOKIE } from "@/lib/commerce";
import { viewer } from "@/lib/http";
import { PublicHeader } from "./chrome";

/** The public header for server pages, showing the signed-in person's portals instead of Log in and Register, and the cart. */
export async function SiteHeader() {
  const user = await viewer().catch(() => null);
  const count = await cartCount(user, (await cookies()).get(GUEST_CART_COOKIE)?.value).catch(() => 0);
  return <PublicHeader user={user ? { name: user.name, roles: user.roles } : undefined} cartCount={count} />;
}
