// The Content-Security-Policy, built per request in middleware.ts. Imported by middleware, so keep
// this free of server-only imports.

/** A fresh random nonce for one request (Web Crypto, which the middleware runtime has). */
export function createNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

/**
 * Scripts run only with this request's nonce. Next.js reads the nonce from the request's CSP
 * header and adds it to its own scripts; 'strict-dynamic' lets those load the page's other chunks.
 * Styles keep 'unsafe-inline' for React's style attributes; adding a nonce there would turn that off.
 */
export function contentSecurityPolicy(nonce: string): string {
  const dev = process.env.NODE_ENV !== "production";
  // Vercel's comments toolbar on preview deployments loads from vercel.live.
  const toolbar = process.env.VERCEL_ENV === "preview" ? " https://vercel.live" : "";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${dev ? " ws:" : ""}${toolbar}`,
    `frame-src 'self'${toolbar}`,
    // The Payfast checkout form posts to Payfast.
    "form-action 'self' https://*.payfast.co.za",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "object-src 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}
