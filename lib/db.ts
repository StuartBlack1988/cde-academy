import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { internal } from "./errors";

let client: SupabaseClient<Database> | null = null;

type PublicSchema = Database["public"];
/** The columns an update of `table` may set, from the generated types. */
export type TableUpdate<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Update"];
/** A database function callable with admin().rpc(). */
export type DbFunction = keyof PublicSchema["Functions"];
/** A Postgres enum's values. */
export type DbEnum<T extends keyof PublicSchema["Enums"]> = PublicSchema["Enums"][T];

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      process.env.SUPABASE_SERVICE_ROLE_KEY &&
      process.env.FIELD_ENCRYPTION_KEY,
  );
}

export function admin(): SupabaseClient<Database> {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured");
  }
  if (!client) {
    client = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL as string,
      process.env.SUPABASE_SERVICE_ROLE_KEY as string,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  }
  return client;
}

type DbResult<T> = { data: T; error: { message: string; code?: string } | null };

/**
 * The data of a Supabase call, or a thrown InternalError if it failed. supabase-js reports a
 * failed write in `error` instead of throwing, so a write that isn't checked looks like success.
 */
export async function must<T>(query: PromiseLike<DbResult<T>>, publicMessage?: string): Promise<T> {
  const { data, error } = await query;
  if (error) throw internal(error, publicMessage);
  return data;
}

/**
 * For a write that follows something that already happened (an audit entry, a failure note):
 * failing it must not report the whole action as failed, so it is logged instead.
 */
export async function logIfFailed(query: PromiseLike<DbResult<unknown>>, what: string): Promise<void> {
  try {
    const { error } = await query;
    if (error) console.error(`${what} failed: ${error.message}`);
  } catch (error) {
    console.error(`${what} failed:`, error instanceof Error ? error.message : error);
  }
}
