import Link from "next/link";
import type { Role } from "@/lib/accounts";
import { BrandMark } from "./brand-mark";
import { LogoutButton } from "./logout-button";
import { initials } from "./ui";

function Logo({ onDark = false }: { onDark?: boolean }) {
  return (
    <Link href="/" className={`flex items-center gap-2.5 no-underline ${onDark ? "text-white" : "text-navy"}`}>
      <BrandMark onDark={onDark} className="h-8 w-auto" />
      <span className="text-xl font-bold tracking-tight">CDE Academy</span>
    </Link>
  );
}

export function PublicHeader() {
  return (
    <>
      <header className="sticky top-0 z-20 border-b border-line bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
          <Logo />
          <nav aria-label="Account" className="flex items-center gap-4 text-sm font-semibold">
            <Link href="/login">Log in</Link>
            <Link href="/register" className="btn no-underline">
              Register
            </Link>
          </nav>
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
          <a href="mailto:Academy@CDEDiabetes.co.za">Academy@CDEDiabetes.co.za</a>
        </nav>
        <span className="text-ink/70">© 2026 CDE Academy</span>
      </div>
    </footer>
  );
}

const labels: Record<Role, string> = { admin: "Admin", client: "Organisation", student: "Student" };

type Portal = "student" | "client" | "admin";

// Portals whose sections are separate tabs (?tab=…), and the tab shown when none is chosen.
const defaultTab: Partial<Record<Portal, string>> = { admin: "courses", student: "my-courses", client: "seats" };

const portalLinks: Record<Portal, [string, string][]> = {
  client: [
    ["?tab=seats", "Seats"],
    ["?tab=buy", "Buy seats"],
    ["?tab=reports", "Reports"],
    ["?tab=payments", "Payments"],
  ],
  admin: [
    ["?tab=courses", "Courses"],
    ["?tab=orders", "Orders"],
    ["?tab=seats", "Seats"],
    ["?tab=refunds", "Refunds"],
    ["?tab=users", "Users"],
    ["?tab=crud", "CRUD"],
    ["?tab=settings", "Settings"],
  ],
  student: [
    ["?tab=my-courses", "My courses"],
    ["?tab=courses", "Courses"],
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
  eyebrow = "CDE Academy",
}: {
  title: string;
  name: string;
  roles: Role[];
  portal?: Portal;
  /** The current tab of a tabbed portal, e.g. "orders"; highlighted and marked aria-current. */
  active?: string;
  eyebrow?: string;
}) {
  const links = portal ? portalLinks[portal] : [];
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
              {roles.length > 1 ? (
                <Link href="/choose-portal" className="btn ghost no-underline">
                  Switch portal
                </Link>
              ) : null}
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

export function rands(cents: number): string {
  return `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "1 month", "3 months". */
export function months(count: number): string {
  return `${count} ${count === 1 ? "month" : "months"}`;
}

export { labels };
