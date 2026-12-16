import Link from "next/link";
import type { Role } from "@/lib/accounts";
import { BrandMark } from "./brand-mark";
import { LogoutButton } from "./logout-button";
import { ContactEmail, initials } from "./ui";

/** The cart link, with how many items it holds. */
function CartLink({ count, onDark = false }: { count: number; onDark?: boolean }) {
  const label = `Cart, ${count === 1 ? "1 item" : `${count} items`}`;
  return (
    <Link
      href="/cart"
      aria-label={label}
      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold no-underline ${
        onDark ? "text-white ring-1 ring-white/30 hover:bg-white/10" : "text-navy ring-1 ring-navy/20 hover:bg-mist"
      }`}
    >
      Cart
      {count ? (
        <span aria-hidden="true" className={`grid h-5 min-w-5 place-items-center rounded-full px-1 text-xs ${onDark ? "bg-white text-navy" : "bg-navy text-white"}`}>
          {count}
        </span>
      ) : null}
    </Link>
  );
}

function Logo({ onDark = false }: { onDark?: boolean }) {
  return (
    <Link href="/" className={`flex items-center gap-2.5 no-underline ${onDark ? "text-white" : "text-navy"}`}>
      <BrandMark onDark={onDark} className="h-8 w-auto" />
      <span className="text-xl font-bold tracking-tight">CDE Academy</span>
    </Link>
  );
}

/**
 * The header on public pages. Signed out it offers Log in and Register; signed in it shows
 * the person's name (to their profile), a button per portal they have, and Log out.
 * Server pages pass `user` through `SiteHeader` in site-header.tsx.
 */
export function PublicHeader({ user, cartCount }: { user?: { name: string; roles: Role[] }; cartCount?: number }) {
  return (
    <>
      <header className="sticky top-0 z-20 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <Logo />
            <nav aria-label="Site" className="text-sm font-semibold">
              <Link href="/resources" className="text-navy">
                Resources
              </Link>
            </nav>
          </div>
          {user ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Link href="/profile" className="flex items-center gap-2 rounded-full pr-2 text-navy no-underline hover:bg-mist" title="Open your profile">
                <span aria-hidden="true" className="grid h-8 w-8 place-items-center rounded-full bg-mist text-xs font-semibold ring-1 ring-navy/20">
                  {initials(user.name)}
                </span>
                <span className="hidden font-medium sm:inline">{user.name}</span>
                <span className="sr-only">, your profile</span>
              </Link>
              {user.roles.length ? <PortalSwitcher roles={user.roles} tone="light" /> : null}
              {cartCount !== undefined ? <CartLink count={cartCount} /> : null}
              <LogoutButton />
            </div>
          ) : (
            <nav aria-label="Account" className="flex items-center gap-4 text-sm font-semibold">
              {cartCount !== undefined ? <CartLink count={cartCount} /> : null}
              <Link href="/login">Log in</Link>
              <Link href="/register" className="btn no-underline">
                Register
              </Link>
            </nav>
          )}
        </div>
      </header>
    </>
  );
}

export function PublicFooter() {
  return (
    <footer className="mt-16 border-t border-line bg-white">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm sm:flex-row sm:items-center sm:justify-between">
        <nav aria-label="Legal" className="flex flex-wrap gap-x-5 gap-y-2">
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/disclaimer">Disclaimer</Link>
          <ContactEmail />
        </nav>
        <span className="text-ink/70">© 2026 CDE Academy</span>
      </div>
    </footer>
  );
}

const labels: Record<Role, string> = { admin: "Admin", client: "Organisation", student: "Student" };

type Portal = "student" | "client" | "admin";

// Portals whose sections are separate tabs (?tab=…), and the tab shown when none is chosen.
const defaultTab: Partial<Record<Portal, string>> = { admin: "products", student: "my-courses", client: "seats" };

const portalLinks: Record<Portal, [string, string][]> = {
  client: [
    ["?tab=seats", "Seats"],
    ["?tab=reports", "Reports"],
    ["?tab=billing", "Billing"],
    ["?tab=library", "Library"],
  ],
  admin: [
    ["?tab=products", "Products"],
    ["?tab=seats", "Seats"],
    ["?tab=users", "Users"],
    ["?tab=billing", "Billing"],
    ["?tab=feedback", "Feedback"],
    ["?tab=cpd", "CPD"],
    ["?tab=system", "System"],
  ],
  student: [
    ["?tab=my-courses", "My courses"],
    ["?tab=courses", "Courses"],
    ["?tab=billing", "Billing"],
    ["?tab=library", "Library"],
  ],
};

/**
 * The signed-in header: gradient band with the user's name, actions, page title and
 * (when `portal` is given) the portal's section tabs.
 */
export function PortalHeader({
  title,
  name,
  roles,
  portal,
  active,
  hiddenTabs = [],
  eyebrow = "CDE Academy",
  cartCount,
}: {
  title: string;
  name: string;
  roles: Role[];
  portal?: Portal;
  /** The current tab of a tabbed portal, e.g. "billing"; highlighted and marked aria-current. */
  active?: string;
  /** Tabs this person may not use, e.g. "reports" for an organisation admin without that permission. */
  hiddenTabs?: string[];
  eyebrow?: string;
  /** Shown as a cart link when given. */
  cartCount?: number;
}) {
  const links = (portal ? portalLinks[portal] : []).filter(([href]) => !hiddenTabs.some((tab) => href === `?tab=${tab}`));
  return (
    <>
      <header className="hero-bg on-dark relative overflow-hidden text-white">
        <div aria-hidden="true" className="dot-grid absolute inset-0" />
        <div className="relative mx-auto max-w-6xl px-4">
          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <Logo onDark />
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Link
                href="/profile"
                className="hidden items-center gap-2 rounded-full pr-2 text-white no-underline hover:bg-white/10 sm:flex"
                title="Open your profile"
              >
                <span
                  aria-hidden="true"
                  className="grid h-8 w-8 place-items-center rounded-full bg-white/15 text-xs font-semibold ring-1 ring-white/30"
                >
                  {initials(name)}
                </span>
                <span className="font-medium underline-offset-4 hover:underline">{name}</span>
                <span className="sr-only">, your profile</span>
              </Link>
              <Link href="/profile" className="text-white sm:hidden">
                Profile
              </Link>
              {roles.length ? <PortalSwitcher roles={roles} current={portal} /> : null}
              {cartCount !== undefined ? <CartLink count={cartCount} onDark /> : null}
              <LogoutButton />
            </div>
          </div>
          <div className={portal ? "pb-2 pt-6" : "pb-10 pt-6"}>
            <p className="text-sm font-semibold uppercase tracking-wider text-white/85">{eyebrow}</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">{title}</h1>
          </div>
          {links.length ? (
            <nav aria-label={`${title} sections`} className="-mx-4 mt-4 overflow-x-auto px-4">
              <ul className="flex min-w-max gap-1">
                {links.map(([href, label]) => {
                  const fallback = portal ? defaultTab[portal] : undefined;
                  const current = Boolean(fallback) && href === `?tab=${active ?? fallback}`;
                  return (
                    <li key={href}>
                      <a
                        href={href}
                        aria-current={current ? "page" : undefined}
                        className={`block rounded-t-lg px-4 py-2.5 text-sm font-semibold no-underline transition-colors ${
                          current ? "bg-paper text-navy" : "text-white/90 hover:bg-white/10 hover:text-white"
                        }`}
                      >
                        {label}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
          ) : null}
        </div>
      </header>
    </>
  );
}

const portalOrder: Portal[] = ["admin", "client", "student"];
const portalHome: Record<Portal, string> = { admin: "/admin", client: "/client", student: "/student" };

/**
 * One button per portal the person has. The portal they are in has a heavier outline and
 * is not a link; outside a portal (the profile page) every button links to its portal.
 */
function PortalSwitcher({ roles, current, tone = "dark" }: { roles: Role[]; current?: Portal; tone?: "dark" | "light" }) {
  const portals = portalOrder.filter((portal) => roles.includes(portal));
  return (
    <nav aria-label="Portals">
      <ul className="flex flex-wrap items-center gap-2">
        {portals.map((portal) =>
          portal === current ? (
            <li key={portal}>
              <span
                aria-current="page"
                className="inline-flex items-center rounded-full border-2 border-white bg-white/15 px-4 py-1.5 text-sm font-bold text-white shadow-sm"
              >
                {labels[portal]}
                <span className="sr-only"> portal, open now</span>
              </span>
            </li>
          ) : (
            <li key={portal}>
              <Link href={portalHome[portal]} className={`btn ${tone === "dark" ? "ghost" : "secondary"} px-4 py-1.5 text-sm no-underline`}>
                {labels[portal]}
                <span className="sr-only"> portal</span>
              </Link>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}

/** "1 month", "3 months". */
export function months(count: number): string {
  return `${count} ${count === 1 ? "month" : "months"}`;
}

export { labels };
