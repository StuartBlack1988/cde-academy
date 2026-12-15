"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState, useTransition } from "react";
import { readJson } from "./read-json";

/** The words every form uses when the server gives no message of its own. */
export const SUBMIT_MESSAGES = {
  failed: "That did not work. Please try again.",
  offline: "Could not reach the server. Check your connection and try again.",
} as const;

type Reply = { error?: string; message?: string };

type Options = {
  /** Re-render the server data in place after a success, keeping the confirmation on screen. */
  refresh?: boolean;
  /** Stay busy after a success, because the page is about to change (a redirect or a router.push). */
  leaving?: boolean;
};

/**
 * Posts JSON to one of the site's API routes, the same way for every form: one request at a time (a ref,
 * so a fast double click can't send twice), the server's error in words or a standard one, the success
 * message, and an optional refresh. Show `error` and `message` with <FormStatus> from components/ui.
 * `post` returns the reply on success and null on failure, so callers can carry on (navigate, close).
 */
export function useSubmit() {
  const router = useRouter();
  const inFlight = useRef(false);
  const [sending, setSending] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const post = useCallback(
    async <T extends object = Reply>(endpoint: string, body: unknown, options: Options = {}): Promise<(T & Reply) | null> => {
      if (inFlight.current) return null;
      inFlight.current = true;
      setSending(true);
      setError("");
      setMessage("");
      let stayBusy = false;
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const json = await readJson<T & Reply>(response);
        if (!response.ok) {
          setError(json.error ?? SUBMIT_MESSAGES.failed);
          return null;
        }
        if (json.message) setMessage(json.message);
        if (options.refresh) startRefresh(() => router.refresh());
        stayBusy = Boolean(options.leaving);
        return json;
      } catch {
        setError(SUBMIT_MESSAGES.offline);
        return null;
      } finally {
        if (!stayBusy) {
          inFlight.current = false;
          setSending(false);
        }
      }
    },
    [router],
  );

  const clear = useCallback(() => {
    setError("");
    setMessage("");
  }, []);

  return { post, busy: sending || refreshing, error, message, setError, setMessage, clear };
}
