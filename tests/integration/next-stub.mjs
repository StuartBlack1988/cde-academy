// Stands in for next/server and next/headers outside a Next request. after() callbacks are
// collected so a test can wait for them with settleAfter().
const pending = [];
export function after(task) {
  pending.push(Promise.resolve().then(typeof task === "function" ? task : () => task));
}
export async function settleAfter() {
  while (pending.length) await pending.shift();
}
export const NextResponse = {
  json(body, init) {
    return new Response(JSON.stringify(body), { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  },
};
export async function cookies() {
  return { getAll: () => [], get: () => undefined, set() {} };
}
export async function headers() {
  return new Headers();
}
