/**
 * Reads an API reply in the browser. A reply that isn't JSON (a platform error page, a timeout)
 * becomes `{ error }` in words, instead of an exception the form never shows.
 */
export async function readJson<T = unknown>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch {
    const error = response.ok
      ? "The server's answer couldn't be read. Refresh the page to see if it worked."
      : `The server couldn't answer (${response.status}). Try again in a moment.`;
    return { error } as T;
  }
}
