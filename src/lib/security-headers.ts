/**
 * Security headers sent with every response (MEM-SEC).
 *
 * Applied twice on purpose:
 * - next.config.ts `headers()` adds them to every route, static files and _next assets included;
 * - src/lib/supabase/middleware.ts (the proxy) adds them to every response it builds itself
 *   (redirects to /login, the 403 rewrite, session-refresh responses), so no path can skip them.
 *
 * This file is imported by next.config.ts with a relative path, so it must not use the `@/` alias
 * or import server-only modules.
 */

export type SecurityHeader = { key: string; value: string };

/** Two years, the HSTS preload minimum is one. */
export const HSTS_MAX_AGE_SECONDS = 63072000;

/** Origin (scheme://host[:port]) of a URL, or null when it is missing or not http(s). */
export function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

type CspOptions = {
  /** NEXT_PUBLIC_SUPABASE_URL: signed Storage URLs (logos, photos, proofs) and the Auth redirect. */
  supabaseUrl?: string | null;
  /** True for `next dev`: React needs eval for its debugging stacks. Never in production. */
  dev?: boolean;
};

/**
 * The Content-Security-Policy value.
 *
 * - script-src allows 'unsafe-inline' because pages are partly statically rendered and Next.js
 *   inlines its bootstrap scripts; a per-request nonce would force every page to render
 *   dynamically (see SECURITY.md, "Content-Security-Policy").
 * - style-src allows 'unsafe-inline' for the org brand colour (inline style attributes).
 * - img-src: our own files, data: (MFA QR code), blob: (proof preview, card download) and
 *   Supabase Storage signed URLs.
 * - form-action: our own server actions, plus the Supabase Auth and Google pages that the Google
 *   sign-in form redirects to.
 * - frame-ancestors 'none': nobody may frame the app (clickjacking). frame-src/object-src 'none'.
 */
export function buildContentSecurityPolicy({ supabaseUrl, dev = false }: CspOptions = {}): string {
  const supabase = originOf(supabaseUrl);
  const supabaseWs = supabase ? supabase.replace(/^http/, "ws") : null;
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", ...(supabase ? [supabase] : [])],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", ...(supabase ? [supabase] : []), ...(supabaseWs ? [supabaseWs] : [])],
    "form-action": ["'self'", ...(supabase ? [supabase] : []), "https://accounts.google.com"],
    "frame-src": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "frame-ancestors": ["'none'"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
  };
  const parts = Object.entries(directives).map(([name, values]) => `${name} ${values.join(" ")}`);
  if (!dev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

/** Every security header, in a stable order. */
export function buildSecurityHeaders(options: CspOptions = {}): SecurityHeader[] {
  return [
    { key: "Content-Security-Policy", value: buildContentSecurityPolicy(options) },
    { key: "Strict-Transport-Security", value: `max-age=${HSTS_MAX_AGE_SECONDS}; includeSubDomains` },
    { key: "X-Content-Type-Options", value: "nosniff" },
    // Legacy twin of frame-ancestors 'none' for old browsers.
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
}

/** The headers for this process, from its environment. */
export function securityHeadersFromEnv(env: Record<string, string | undefined> = process.env): SecurityHeader[] {
  return buildSecurityHeaders({ supabaseUrl: env.NEXT_PUBLIC_SUPABASE_URL, dev: env.NODE_ENV === "development" });
}

/** Sets every security header on `headers` (a Response's or NextResponse's headers). */
export function applySecurityHeaders(
  headers: { set(name: string, value: string): void },
  list: readonly SecurityHeader[] = securityHeadersFromEnv(),
): void {
  for (const { key, value } of list) headers.set(key, value);
}
