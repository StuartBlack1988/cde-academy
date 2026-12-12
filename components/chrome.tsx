import Link from "next/link";
import type { Role } from "@/lib/accounts";
import { LogoutButton } from "./logout-button";

export function PublicHeader() {
  return (
    <header className="sticky top-0 z-20 border-b border-line bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="flex items-center gap-2 text-navy no-underline">
          <span
            aria-hidden="true"
            className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-br from-navy to-bright text-sm font-bold text-white"
          >
            C
          </span>
          <span className="text-xl font-bold tracking-tight">CDE Academy</span>
        </Link>
        <nav aria-label="Account" className="flex items-center gap-4 text-sm font-semibold">
          <Link href="/login">Log in</Link>
          <Link href="/register" className="btn no-underline">
            Register
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="mt-16 border-t border-line bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap gap-4 px-4 py-6 text-sm">
        <Link href="/privacy">Privacy</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/disclaimer">Disclaimer</Link>
        <span className="text-ink/70">Academy@CDEDiabetes.co.za</span>
        <span className="text-ink/50">© 2026 CDE Academy</span>
      </div>
    </footer>
  );
}

const labels: Record<Role, string> = { admin: "Admin", client: "Client", student: "Student" };

export function PortalHeader({
  title,
  name,
  roles,
}: {
  title: string;
  name: string;
  roles: Role[];
}) {
  return (
    <header className="bg-navy text-white">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4">
        <div>
          <p className="text-sm text-white/80">CDE Academy</p>
          <h1 className="text-2xl font-semibold">{title}</h1>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span>{name}</span>
          {roles.length > 1 ? (
            <Link href="/choose-portal" className="btn secondary no-underline">
              Switch portal
            </Link>
          ) : null}
          <LogoutButton />
        </div>
      </div>
    </header>
  );
}

export function PortalNav({ current }: { current: "student" | "client" | "admin" }) {
  const links =
    current === "client"
      ? [
          ["#seats", "Seats"],
          ["#people", "People"],
          ["#payments", "Payments"],
        ]
      : current === "admin"
        ? [
            ["?tab=courses", "Courses"],
            ["?tab=orders", "Orders"],
            ["?tab=refunds", "Refunds"],
            ["?tab=users", "Users"],
            ["?tab=settings", "Settings"],
          ]
        : [["#courses", "My courses"]];
  return (
    <nav className="bg-blue text-white">
      <div className="mx-auto flex max-w-5xl gap-4 px-4 py-2 text-sm">
        {links.map(([href, label]) => (
          <a key={href} href={href} className="text-white no-underline">
            {label}
          </a>
        ))}
      </div>
    </nav>
  );
}

export function rands(cents: number): string {
  return `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export { labels };
