// In-memory fallback for lib/http.ts limitBy(), used when the database limiter can't be reached.
// It only sees one serverless instance, so it is a backstop, not the real limit.

const hits = new Map<string, number[]>();
const PRUNE_ABOVE = 5_000;

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (hits.size > PRUNE_ABOVE) prune(now, windowMs);
  const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

function prune(now: number, windowMs: number) {
  for (const [key, times] of hits) {
    if (times.every((at) => now - at >= windowMs)) hits.delete(key);
  }
}
