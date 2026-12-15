/**
 * Route access rules used by src/proxy.ts. Keep this list in sync with the app/ folder.
 */

/**
 * Routes reachable without signing in. A prefix also covers its sub-paths.
 * `/api/jobs` (MEM-07-3) is for schedulers, not people: each job route checks its own secret and
 * answers 401 without it, so the proxy must not redirect those calls to /login.
 */
export const PUBLIC_ROUTES = ["/login", "/auth", "/forbidden", "/apply", "/verify", "/directory", "/api/jobs"] as const;

/**
 * Public routes under a dynamic segment (no sign-in): the join page `/o/<slug>/join` (MEM-04),
 * the member verify page `/o/<slug>/verify/<member no>` (MEM-08, opened by the card's QR code)
 * and the club's member directory `/o/<slug>/directory` (MEM-08-5; 404 unless the club turned it
 * on). Only the exact pages match; every other `/o/...` page still needs sign-in.
 */
export const PUBLIC_ROUTE_PATTERNS: readonly RegExp[] = [
  /^\/o\/[^/]+\/join\/?$/,
  /^\/o\/[^/]+\/verify\/[^/]+\/?$/,
  /^\/o\/[^/]+\/directory\/?$/,
];

/** Routes that require the admin role. */
export const ADMIN_ROUTES = ["/admin"] as const;

/**
 * Public org landing page: exactly /o/<slug> (optional trailing slash). /o/new and every deeper
 * path (/o/<slug>/settings, /levels, ...) stay behind sign-in.
 */
const ORG_LANDING_PATTERN = /^\/o\/(?!new\/?$)[^/]+\/?$/;

function matches(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isPublicRoute(pathname: string): boolean {
  return (
    PUBLIC_ROUTES.some((p) => matches(pathname, p)) ||
    PUBLIC_ROUTE_PATTERNS.some((re) => re.test(pathname)) ||
    ORG_LANDING_PATTERN.test(pathname)
  );
}

export function isAdminRoute(pathname: string): boolean {
  return ADMIN_ROUTES.some((p) => matches(pathname, p));
}

/** Placeholder origin used only to check that a path cannot leave the site. */
const CHECK_ORIGIN = "https://same-origin.invalid";

/**
 * Sanitizes a post-login redirect target to prevent open redirects:
 * only same-origin absolute paths are allowed.
 *
 * Control characters are rejected because URL parsers (and browsers reading a Location header)
 * silently drop tabs and newlines: "/\t/evil.example" would become "//evil.example" (MEM-02-3).
 * The final URL check is a second line of defense for any other trick.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(next)) {
    return fallback;
  }
  try {
    if (new URL(next, CHECK_ORIGIN).origin !== CHECK_ORIGIN) return fallback;
  } catch {
    return fallback;
  }
  return next;
}
