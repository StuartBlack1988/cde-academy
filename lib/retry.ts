/**
 * When the background worker tries a failed order step again (provisioning or invoicing).
 * Pure, so it is unit-tested: no database calls and no `@/` imports.
 *
 * Waits 5, 10, 20, 40… minutes between tries, at most 6 hours apart, and stops after
 * MAX_ATTEMPTS failures (about a day). An admin can then start it again from the Billing tab.
 */

export const MAX_ATTEMPTS = 10;
const FIRST_DELAY_MS = 5 * 60 * 1000;
const MAX_DELAY_MS = 6 * 60 * 60 * 1000;

/** How long to wait after the `failures`-th failure (1 for the first) before trying again. */
export function retryDelayMs(failures: number): number {
  const exponent = Math.max(0, failures - 1);
  return Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** Math.min(exponent, 30));
}

/** The time of the next try after `failures` failures, or null once the worker should stop trying. */
export function nextRetryAt(failures: number, now: Date): Date | null {
  if (failures >= MAX_ATTEMPTS) return null;
  return new Date(now.getTime() + retryDelayMs(failures));
}

/** The worker has stopped trying this step until an admin starts it again. */
export function gaveUp(failures: number): boolean {
  return failures >= MAX_ATTEMPTS;
}

/** Whether a step that isn't complete should be tried in this pass. */
export function retryDue(step: { status: string; failures: number; retryAt: string | null }, now: Date): boolean {
  if (step.status === "complete") return false;
  if (gaveUp(step.failures)) return false;
  return !step.retryAt || new Date(step.retryAt).getTime() <= now.getTime();
}
