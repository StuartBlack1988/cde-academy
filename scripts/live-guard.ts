// The test and demo scripts make dummy accounts, orders and refunds. They must never run against
// the live site's database (POPIA audit L6). At launch, mark it live:
//   update public.platform_settings set site_live = true where id = 1;

import type { SupabaseClient } from "@supabase/supabase-js";

export async function refuseIfLive(db: SupabaseClient): Promise<void> {
  const { data, error } = await db.from("platform_settings").select("site_live").eq("id", 1).maybeSingle();
  if (error) {
    console.error(`Could not check whether this database is live: ${error.message}`);
    process.exit(1);
  }
  if (data?.site_live) {
    console.error("This database is marked live (platform_settings.site_live). Test and demo scripts don't run against it.");
    process.exit(1);
  }
}
