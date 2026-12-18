import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { DB_SCHEMA } from "@/config/app";
import { getSupabaseEnv } from "@/lib/env";
import { isAdminRoute, isPublicRoute } from "@/lib/routes";
import { applySecurityHeaders } from "@/lib/security-headers";
import type { Database } from "./types";

/** Copies auth cookies (e.g. a refreshed session) onto a redirect/rewrite response. */
function withCookies(source: NextResponse, target: NextResponse): NextResponse {
  source.cookies.getAll().forEach((cookie) => target.cookies.set(cookie));
  return target;
}

/**
 * Called from src/proxy.ts (Next.js 16 renamed middleware.ts to proxy.ts) on every matched request:
 * 1. refreshes the Supabase session cookie,
 * 2. sends signed-out users to /login (except public routes),
 * 3. returns a 403 page for /admin/* unless the user's role is admin.
 *
 * This is an optimistic check. Pages and server actions must still call
 * requireUser()/requireRole() from @/lib/auth/session, and RLS protects the data.
 *
 * Every response it returns (pass-through, redirect or 403 rewrite) carries the security headers
 * from @/lib/security-headers (MEM-SEC); next.config.ts adds the same ones to every other route.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  const response = await refreshSessionAndGuard(request);
  applySecurityHeaders(response.headers);
  return response;
}

async function refreshSessionAndGuard(request: NextRequest): Promise<NextResponse> {
  const { url, anonKey } = getSupabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database, typeof DB_SCHEMA>(url, anonKey, {
    db: { schema: DB_SCHEMA },
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
        Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  // Do not put code between createServerClient and getClaims(): it refreshes the session.
  let userId: string | null = null;
  try {
    const { data } = await supabase.auth.getClaims();
    userId = typeof data?.claims?.sub === "string" ? data.claims.sub : null;
  } catch {
    userId = null; // Supabase unreachable or misconfigured: treat as signed out.
  }

  const { pathname, search } = request.nextUrl;

  if (!userId) {
    if (isPublicRoute(pathname)) return response;
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    if (pathname !== "/") loginUrl.searchParams.set("next", `${pathname}${search}`);
    return withCookies(response, NextResponse.redirect(loginUrl));
  }

  if (isAdminRoute(pathname)) {
    const { data: roleRow } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .maybeSingle();

    if (roleRow?.role !== "admin") {
      const forbiddenUrl = request.nextUrl.clone();
      forbiddenUrl.pathname = "/forbidden";
      forbiddenUrl.search = "";
      return withCookies(response, NextResponse.rewrite(forbiddenUrl, { status: 403 }));
    }
  }

  return response;
}
