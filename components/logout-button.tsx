"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function LogoutButton() {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);
  return (
    <button
      className="secondary"
      type="button"
      disabled={leaving}
      aria-busy={leaving}
      onClick={async () => {
        setLeaving(true);
        // Go to the login page even if the request fails: the session cookie is cleared or will expire.
        await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
        router.push("/login");
        router.refresh();
      }}
    >
      {leaving ? "Logging out…" : "Log out"}
    </button>
  );
}
