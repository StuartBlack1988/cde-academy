/**
 * An error whose detail (a database or integration message) belongs in the server log and in
 * the order records admins see, but not in a response to the person who made the request.
 */
export class InternalError extends Error {
  constructor(
    detail: string,
    readonly publicMessage: string,
  ) {
    super(detail);
    this.name = "InternalError";
  }
}

export { forLog, redact } from "./redact";

export const GENERIC_ERROR = "Something went wrong. Please try again.";

/** Wraps a Supabase (or other) error: `throw internal(error, "Could not save the course")`. */
export function internal(error: { message?: string } | null | undefined, publicMessage = GENERIC_ERROR): InternalError {
  return new InternalError(error?.message || publicMessage, publicMessage);
}
