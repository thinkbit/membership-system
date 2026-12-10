import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Security tests for the OAuth callback (MEM-02-3): it may only send the user to a path on this
 * site, and it enforces the company email domain on the server. Supabase is a fake.
 */

const SITE = "https://members.example.com";

const auth = vi.hoisted(() => ({
  email: "juan@example.com" as string | null,
  exchangeError: null as { message: string } | null,
  signOut: vi.fn(async () => ({ error: null })),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      exchangeCodeForSession: vi.fn(async () =>
        auth.exchangeError
          ? { data: { user: null }, error: auth.exchangeError }
          : { data: { user: { id: "u1", email: auth.email } }, error: null },
      ),
      signOut: auth.signOut,
    },
  })),
}));

const claim = vi.hoisted(() => ({ claimMemberships: vi.fn(async () => 0) }));
vi.mock("@/lib/auth/claim", () => claim);
vi.mock("@/lib/env", () => ({ getAllowedEmailDomain: () => "example.com" }));

const { GET } = await import("./route");

async function callback(query: string): Promise<URL> {
  const response = await GET(new NextRequest(`${SITE}/auth/callback?${query}`));
  expect(response.status).toBe(307);
  return new URL(response.headers.get("location") ?? "");
}

beforeEach(() => {
  auth.email = "juan@example.com";
  auth.exchangeError = null;
  auth.signOut.mockClear();
  claim.claimMemberships.mockClear();
});

describe("GET /auth/callback", () => {
  it("redirects to a path on this site after sign-in and claims memberships", async () => {
    const url = await callback(`code=abc&next=${encodeURIComponent("/o/sample-alumni/settings?tab=1")}`);
    expect(url.origin).toBe(SITE);
    expect(`${url.pathname}${url.search}`).toBe("/o/sample-alumni/settings?tab=1");
    expect(claim.claimMemberships).toHaveBeenCalledOnce();
  });

  it.each([
    "https://evil.example/steal",
    "//evil.example",
    "/\\evil.example",
    "/\t/evil.example", // fails without the MEM-02-3 safeNextPath fix: the tab is dropped -> //evil.example
    "/\n/evil.example",
    "javascript:alert(1)",
  ])("sends an external redirect %j to the default page", async (next) => {
    const url = await callback(`code=abc&next=${encodeURIComponent(next)}`);
    expect(url.origin).toBe(SITE);
    expect(url.pathname).toBe("/");
  });

  it("uses the default page when next is missing", async () => {
    const url = await callback("code=abc");
    expect(url.href).toBe(`${SITE}/`);
  });

  it("sends a missing or bad code to the login page", async () => {
    expect((await callback("next=/profile")).pathname).toBe("/login");
    auth.exchangeError = { message: "invalid grant" };
    const url = await callback("code=bad&next=/profile");
    expect(`${url.pathname}${url.search}`).toBe("/login?error=auth");
    expect(claim.claimMemberships).not.toHaveBeenCalled();
  });

  it("signs out an account outside the company domain and never claims for it", async () => {
    auth.email = "intruder@evil.example";
    const url = await callback("code=abc&next=/profile");
    expect(`${url.pathname}${url.search}`).toBe("/login?error=domain");
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(claim.claimMemberships).not.toHaveBeenCalled();
  });
});
