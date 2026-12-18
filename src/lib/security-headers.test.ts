import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import nextConfig from "../../next.config";
import { buildContentSecurityPolicy, buildSecurityHeaders, originOf } from "./security-headers";

/*
 * MEM-SEC: every response must send Content-Security-Policy (with frame-ancestors 'none'),
 * Strict-Transport-Security and X-Content-Type-Options. Checked on both places that set them:
 * next.config.ts headers() (every route) and the proxy (responses it builds itself).
 */

const REQUIRED = ["Content-Security-Policy", "Strict-Transport-Security", "X-Content-Type-Options"] as const;

function expectSecurityHeaders(get: (name: string) => string | null | undefined) {
  for (const name of REQUIRED) expect(get(name), name).toBeTruthy();
  const csp = get("Content-Security-Policy") ?? "";
  expect(csp).toMatch(/(^|;\s*)frame-ancestors 'none'(;|$)/);
  expect(csp).toMatch(/(^|;\s*)default-src 'self'(;|$)/);
  expect(csp).toMatch(/(^|;\s*)object-src 'none'(;|$)/);
  expect(get("Strict-Transport-Security")).toMatch(/max-age=\d{8,}/);
  expect(get("X-Content-Type-Options")).toBe("nosniff");
}

describe("buildContentSecurityPolicy", () => {
  it("forbids framing, plugins and foreign scripts", () => {
    const csp = buildContentSecurityPolicy({ supabaseUrl: "https://abc.supabase.co" });
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("frame-src 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
    expect(csp).toMatch(/script-src 'self' 'unsafe-inline'(;|$)/);
    expect(csp).not.toContain("unsafe-eval");
    expect(csp).toContain("upgrade-insecure-requests");
  });

  it("allows only the Supabase origin for images, fetches and the Google sign-in redirect", () => {
    const csp = buildContentSecurityPolicy({ supabaseUrl: "https://abc.supabase.co/some/path" });
    expect(csp).toContain("img-src 'self' data: blob: https://abc.supabase.co;");
    expect(csp).toContain("connect-src 'self' https://abc.supabase.co wss://abc.supabase.co;");
    expect(csp).toContain("form-action 'self' https://abc.supabase.co https://accounts.google.com;");
  });

  it("ignores a missing or malformed Supabase URL instead of opening the policy", () => {
    for (const url of [undefined, "", "not a url", "javascript:alert(1)"]) {
      const csp = buildContentSecurityPolicy({ supabaseUrl: url });
      expect(csp).toContain("img-src 'self' data: blob:;");
      expect(csp).toContain("connect-src 'self';");
    }
  });

  it("adds unsafe-eval only in development", () => {
    expect(buildContentSecurityPolicy({ dev: true })).toContain("'unsafe-eval'");
    expect(buildContentSecurityPolicy({ dev: true })).not.toContain("upgrade-insecure-requests");
  });
});

describe("originOf", () => {
  it("keeps scheme, host and port only", () => {
    expect(originOf("http://127.0.0.1:54421/rest/v1")).toBe("http://127.0.0.1:54421");
    expect(originOf("ftp://example.com")).toBeNull();
  });
});

describe("buildSecurityHeaders", () => {
  it("contains every required header", () => {
    const list = buildSecurityHeaders({ supabaseUrl: "https://abc.supabase.co" });
    expectSecurityHeaders((name) => list.find((h) => h.key === name)?.value);
    expect(list.find((h) => h.key === "X-Frame-Options")?.value).toBe("DENY");
  });
});

describe("next.config.ts headers()", () => {
  it("applies the security headers to every path", async () => {
    expect(nextConfig.headers).toBeTypeOf("function");
    const rules = await nextConfig.headers!();
    const catchAll = rules.find((r) => r.source === "/:path*");
    expect(catchAll, "a rule for every path").toBeDefined();
    expect(catchAll!.has ?? []).toHaveLength(0);
    expect(catchAll!.missing ?? []).toHaveLength(0);
    expectSecurityHeaders((name) => catchAll!.headers.find((h) => h.key === name)?.value);
  });

  it("does not advertise the framework", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});

describe("proxy responses", () => {
  const getClaims = vi.fn();
  const roleRow = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "placeholder-anon-key");
    vi.doMock("@supabase/ssr", () => ({
      createServerClient: () => ({
        auth: { getClaims },
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: roleRow }) }) }),
      }),
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock("@supabase/ssr");
  });

  async function run(path: string) {
    const { updateSession } = await import("@/lib/supabase/middleware");
    return updateSession(new NextRequest(new URL(path, "https://app.example.com")));
  }

  it("sets them on the redirect to /login", async () => {
    getClaims.mockResolvedValue({ data: null });
    const res = await run("/o/some-club/members");
    expect(res.status).toBe(307);
    expectSecurityHeaders((name) => res.headers.get(name));
  });

  it("sets them on a public page passed through", async () => {
    getClaims.mockResolvedValue({ data: null });
    const res = await run("/login");
    expect(res.status).toBe(200);
    expectSecurityHeaders((name) => res.headers.get(name));
  });

  it("sets them on the 403 rewrite for /admin", async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: "00000000-0000-4000-8000-000000000001" } } });
    roleRow.mockResolvedValue({ data: { role: "member" } });
    const res = await run("/admin");
    expect(res.status).toBe(403);
    expectSecurityHeaders((name) => res.headers.get(name));
  });
});
