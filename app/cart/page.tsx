import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { CartScreen } from "@/components/cart";
import { PublicFooter, PublicHeader } from "@/components/chrome";
import { cartView, GUEST_CART_COOKIE, releasePayment } from "@/lib/commerce";
import { isSupabaseConfigured } from "@/lib/db";
import { viewer } from "@/lib/http";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const metadata = { title: "Your cart" };

export default async function CartPage({ searchParams }: { searchParams: Promise<{ paid?: string; cancelled?: string }> }) {
  if (!isSupabaseConfigured()) notFound();
  const query = await searchParams;
  const user = await viewer();
  // Back from Payfast having cancelled: the lines that payment held can be paid for again.
  if (user && query.cancelled && UUID.test(query.cancelled)) await releasePayment(user, query.cancelled).catch(() => undefined);
  const cart = await cartView(user, (await cookies()).get(GUEST_CART_COOKIE)?.value);
  return (
    <>
      <PublicHeader user={user ? { name: user.name, roles: user.roles } : undefined} cartCount={cart.lines.length} />
      <main id="main" className="mx-auto grid max-w-4xl gap-6 px-4 py-10">
        <h1 className="text-3xl font-semibold tracking-tight text-navy">Your cart</h1>
        <CartScreen
          cart={cart}
          paid={query.paid === "1"}
          cancelled={Boolean(query.cancelled)}
          portals={user ? user.roles.filter((role) => role === "student" || role === "client") : []}
        />
      </main>
      <PublicFooter />
    </>
  );
}
