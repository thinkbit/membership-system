/**
 * Route access rules used by src/proxy.ts. Keep this list in sync with the app/ folder.
 */

/** Routes reachable without signing in. A prefix also covers its sub-paths. */
export const PUBLIC_ROUTES = ["/login", "/auth", "/forbidden", "/apply", "/verify", "/directory"] as const;

/**
 * Public routes under a dynamic segment (no sign-in): the join page `/o/<slug>/join` (MEM-04).
 * Only the exact page matches; every other `/o/...` page still needs sign-in.
 */
export const PUBLIC_ROUTE_PATTERNS: readonly RegExp[] = [/^\/o\/[^/]+\/join\/?$/];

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

/**
 * Sanitizes a post-login redirect target to prevent open redirects:
 * only same-origin absolute paths are allowed.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) {
    return fallback;
  }
  return next;
}
