import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * MEM-SEC: rate limits for sign-in and public forms. A fake Supabase client counts attempts per
 * (action, key) like membership.hit_rate_limit() does; supabase/tests/security_hardening.test.sql
 * checks the real function.
 */

const db = vi.hoisted(() => ({
  counts: new Map<string, number>(),
  calls: [] as { action: string; client_key: string }[],
  fail: false as false | "error" | "throw",
}));

vi.mock("@/lib/env", () => ({ getRateLimitSecret: () => "test-secret-not-real" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    async rpc(name: string, args: { action: string; client_key: string }) {
      if (db.fail === "throw") throw new Error("fetch failed for user ana@example.com");
      if (db.fail === "error") return { data: null, error: { code: "PGRST000", message: "connection refused" } };
      expect(name).toBe("hit_rate_limit");
      db.calls.push(args);
      const key = `${args.action}:${args.client_key}`;
      const hits = (db.counts.get(key) ?? 0) + 1;
      db.counts.set(key, hits);
      return { data: hits <= 10, error: null };
    },
  }),
}));

const { checkRateLimit, hitFallbackLimit, rateLimitKey, resetFallbackLimits, RATE_LIMIT_PER_MINUTE, RATE_LIMITED_MESSAGE } =
  await import("./rate-limit");

function headersFrom(ip: string): Headers {
  return new Headers({ "x-forwarded-for": `${ip}, 10.0.0.1` });
}

beforeEach(() => {
  db.counts.clear();
  db.calls = [];
  db.fail = false;
  resetFallbackLimits();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("rateLimitKey", () => {
  it("is a hex SHA-256 HMAC that never contains the IP", () => {
    const key = rateLimitKey("sign_in_code", "203.0.113.7", "s1");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain("203");
  });

  it("depends on the action, the IP and the secret", () => {
    const base = rateLimitKey("join", "203.0.113.7", "s1");
    expect(rateLimitKey("join", "203.0.113.7", "s1")).toBe(base);
    expect(rateLimitKey("sign_in_code", "203.0.113.7", "s1")).not.toBe(base);
    expect(rateLimitKey("join", "203.0.113.8", "s1")).not.toBe(base);
    expect(rateLimitKey("join", "203.0.113.7", "s2")).not.toBe(base);
  });
});

describe("checkRateLimit", () => {
  it("allows 10 attempts per minute from one address and refuses the 11th", async () => {
    const results: boolean[] = [];
    for (let i = 0; i < 11; i++) results.push(await checkRateLimit("sign_in_code", headersFrom("203.0.113.7")));
    expect(results.slice(0, 10).every(Boolean)).toBe(true);
    expect(results[10]).toBe(false);
    expect(RATE_LIMIT_PER_MINUTE).toBe(10);
  });

  it("counts each address and each action separately", async () => {
    for (let i = 0; i < 11; i++) await checkRateLimit("join", headersFrom("203.0.113.7"));
    expect(await checkRateLimit("join", headersFrom("203.0.113.8"))).toBe(true);
    expect(await checkRateLimit("sign_in_code", headersFrom("203.0.113.7"))).toBe(true);
  });

  it("sends the database only the hashed key, never the IP", async () => {
    await checkRateLimit("join", headersFrom("203.0.113.7"));
    expect(db.calls[0]).toEqual({ action: "join", client_key: rateLimitKey("join", "203.0.113.7", "test-secret-not-real") });
    expect(JSON.stringify(db.calls)).not.toContain("203.0.113.7");
  });

  it("prefers Netlify's client IP header over x-forwarded-for, which a client can forge", async () => {
    const headers = new Headers({ "x-nf-client-connection-ip": "198.51.100.1", "x-forwarded-for": "203.0.113.99" });
    await checkRateLimit("join", headers);
    expect(db.calls[0].client_key).toBe(rateLimitKey("join", "198.51.100.1", "test-secret-not-real"));
  });

  it.each(["error", "throw"] as const)("keeps limiting in memory when the database fails (%s)", async (mode) => {
    db.fail = mode;
    const results: boolean[] = [];
    for (let i = 0; i < 11; i++) results.push(await checkRateLimit("sign_in_verify", headersFrom("203.0.113.7")));
    expect(results.filter(Boolean)).toHaveLength(10);
    expect(results[10]).toBe(false);
    // The failure is logged without personal data.
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
    expect(logged).not.toContain("ana@example.com");
  });

  it("has a clear message for the refused attempt", () => {
    expect(RATE_LIMITED_MESSAGE).toMatch(/too many attempts/i);
    expect(RATE_LIMITED_MESSAGE).toMatch(/wait a minute/i);
  });
});

describe("hitFallbackLimit", () => {
  it("starts again in the next minute", () => {
    const start = Date.UTC(2026, 11, 18, 1, 0, 5);
    for (let i = 0; i < 10; i++) expect(hitFallbackLimit("k", start)).toBe(true);
    expect(hitFallbackLimit("k", start + 1000)).toBe(false);
    expect(hitFallbackLimit("k", start + 60_000)).toBe(true);
  });
});
