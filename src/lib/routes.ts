/**
 * Route access rules used by src/proxy.ts. Keep this list in sync with the app/ folder.
 */

/** Routes reachable without signing in. A prefix also covers its sub-paths. */
export const PUBLIC_ROUTES = ["/login", "/auth", "/forbidden", "/apply", "/verify", "/directory"] as const;

/** Routes that require the admin role. */
export const ADMIN_ROUTES = ["/admin"] as const;

function matches(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isPublicRoute(pathname: string): boolean {
  return PUBLIC_ROUTES.some((p) => matches(pathname, p));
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
