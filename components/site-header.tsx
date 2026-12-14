import { viewer } from "@/lib/http";
import { PublicHeader } from "./chrome";

/** The public header for server pages, showing the signed-in person's portals instead of Log in and Register. */
export async function SiteHeader() {
  const user = await viewer().catch(() => null);
  return <PublicHeader user={user ? { name: user.name, roles: user.roles } : undefined} />;
}
