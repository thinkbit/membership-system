import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * MEM-SEC: sign-in is rate-limited per network. The 11th attempt in a minute from one address is
 * refused with a clear message, and Supabase Auth is not called for it (no code is emailed, no code
 * is checked, no Google redirect is made). The real src/lib/rate-limit.ts runs against a fake
 * hit_rate_limit() that counts like the database function.
 */

const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT;${url}`), { url });
  }),
}));
vi.mock("next/navigation", () => nav);

const req = vi.hoisted(() => ({ ip: "203.0.113.7" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-nf-client-connection-ip": req.ip, origin: "https://members.example.com" }),
}));
vi.mock("@/lib/env", () => ({
  getAllowedEmailDomain: () => "example.com",
  getSiteUrl: () => "https://members.example.com",
  getRateLimitSecret: () => "test-secret-not-real",
}));
vi.mock("@/lib/auth/claim", () => ({ claimMemberships: vi.fn(async () => 0) }));

const sb = vi.hoisted(() => ({
  counts: new Map<string, number>(),
  otpCalls: 0,
  verifyCalls: 0,
  oauthCalls: 0,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    async rpc(_name: string, args: { action: string; client_key: string }) {
      const key = `${args.action}:${args.client_key}`;
      const hits = (sb.counts.get(key) ?? 0) + 1;
      sb.counts.set(key, hits);
      return { data: hits <= 10, error: null };
    },
    auth: {
      async signInWithOtp() {
        sb.otpCalls++;
        return { data: {}, error: null };
      },
      async verifyOtp() {
        sb.verifyCalls++;
        return { data: {}, error: { status: 403, message: "Token has expired or is invalid" } };
      },
      async signInWithOAuth() {
        sb.oauthCalls++;
        return { data: { url: "https://accounts.google.com/o/oauth2/auth" }, error: null };
      },
    },
  })),
}));

const { sendEmailCode, signInWithGoogle, verifyEmailCode } = await import("./actions");
const { signInErrorMessage } = await import("@/lib/auth/sign-in-messages");

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

async function redirectOf(action: Promise<unknown>): Promise<URL> {
  const error = await action.then(
    () => null,
    (e: unknown) => e,
  );
  const url = (error as { url?: string } | null)?.url;
  if (!url) throw new Error("expected a redirect");
  return new URL(url, "https://members.example.com");
}

beforeEach(() => {
  sb.counts.clear();
  sb.otpCalls = 0;
  sb.verifyCalls = 0;
  sb.oauthCalls = 0;
  req.ip = "203.0.113.7";
});

describe("sign-in rate limit", () => {
  it("refuses the 11th code request in a minute from one address, without emailing a code", async () => {
    for (let i = 0; i < 10; i++) {
      const url = await redirectOf(sendEmailCode(form({ email: `user${i}@example.com` })));
      expect(url.searchParams.get("error")).toBeNull();
    }
    expect(sb.otpCalls).toBe(10);

    const refused = await redirectOf(sendEmailCode(form({ email: "user10@example.com", next: "/o/x" })));
    expect(refused.pathname).toBe("/login");
    expect(refused.searchParams.get("error")).toBe("too_many");
    expect(refused.searchParams.get("next")).toBe("/o/x");
    expect(sb.otpCalls).toBe(10);
    expect(signInErrorMessage("too_many", "example.com")).toBe(
      "Too many attempts from your network. Wait a minute, then try again.",
    );
  });

  it("keeps 'Send a new code' on the code step when it is refused", async () => {
    for (let i = 0; i < 10; i++) await redirectOf(sendEmailCode(form({ email: "ana@example.com", resend: "1" })));
    const refused = await redirectOf(sendEmailCode(form({ email: "ana@example.com", resend: "1" })));
    expect(refused.searchParams.get("step")).toBe("code");
    expect(refused.searchParams.get("error")).toBe("too_many");
  });

  it("refuses the 11th code check in a minute, so codes cannot be guessed quickly", async () => {
    for (let i = 0; i < 10; i++) {
      const url = await redirectOf(verifyEmailCode(form({ email: "ana@example.com", code: "000000" })));
      expect(url.searchParams.get("error")).toBe("code");
    }
    const refused = await redirectOf(verifyEmailCode(form({ email: "ana@example.com", code: "123456" })));
    expect(refused.searchParams.get("error")).toBe("too_many");
    expect(refused.searchParams.get("step")).toBe("code");
    expect(sb.verifyCalls).toBe(10);
  });

  it("refuses the 11th Google sign-in start in a minute", async () => {
    for (let i = 0; i < 10; i++) {
      const url = await redirectOf(signInWithGoogle(form({})));
      expect(url.hostname).toBe("accounts.google.com");
    }
    const refused = await redirectOf(signInWithGoogle(form({})));
    expect(refused.pathname).toBe("/login");
    expect(refused.searchParams.get("error")).toBe("too_many");
    expect(sb.oauthCalls).toBe(10);
  });

  it("does not block another address", async () => {
    for (let i = 0; i < 11; i++) await redirectOf(sendEmailCode(form({ email: "ana@example.com" })));
    req.ip = "198.51.100.20";
    const url = await redirectOf(sendEmailCode(form({ email: "ana@example.com" })));
    expect(url.searchParams.get("error")).toBeNull();
  });
});
