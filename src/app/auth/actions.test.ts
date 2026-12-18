import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Security tests for the email-code sign-in actions (MEM-02-3):
 * - the messages are the same whether or not the email already has an account,
 * - every input is validated on the server before Supabase is called,
 * - Supabase error details never reach the page, and the redirect target stays on this site.
 * Supabase and Next's redirect() are fakes; redirect() throws like the real one.
 */

const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT;${url}`), { url });
  }),
}));
vi.mock("next/navigation", () => nav);
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
// MEM-SEC: the rate limit has its own tests (actions.rate-limit.test.ts); here it always allows.
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => true }));
vi.mock("@/lib/env", () => ({
  getAllowedEmailDomain: () => "example.com",
  getSiteUrl: () => "https://members.example.com",
}));

const claim = vi.hoisted(() => ({ claimMemberships: vi.fn(async () => 0) }));
vi.mock("@/lib/auth/claim", () => claim);

/** Emails that already have an account. Supabase is told to create missing ones, so both behave alike. */
const EXISTING = new Set(["ana@example.com"]);
const VALID_CODE = "123456";

const sb = vi.hoisted(() => ({
  otpCalls: [] as { email: string; options?: { shouldCreateUser?: boolean } }[],
  verifyCalls: [] as { email: string; token: string }[],
  otpError: null as { status?: number; message: string } | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    auth: {
      async signInWithOtp(args: { email: string; options?: { shouldCreateUser?: boolean } }) {
        sb.otpCalls.push(args);
        if (sb.otpError) return { data: {}, error: sb.otpError };
        // Like Supabase with shouldCreateUser: an unknown email gets a new account and a code.
        if (!EXISTING.has(args.email) && args.options?.shouldCreateUser !== true) {
          return { data: {}, error: { status: 422, message: "Signups not allowed for otp" } };
        }
        return { data: {}, error: null };
      },
      async verifyOtp(args: { email: string; token: string }) {
        sb.verifyCalls.push(args);
        return args.token === VALID_CODE
          ? { data: { user: { id: "u1" } }, error: null }
          : { data: {}, error: { status: 403, message: `Token has expired or is invalid for ${args.email}` } };
      },
    },
  })),
}));

const { sendEmailCode, verifyEmailCode } = await import("./actions");

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

/** Runs a server action and returns where it redirected. */
async function redirectOf(action: Promise<unknown>): Promise<URL> {
  const error = await action.then(
    () => null,
    (e: unknown) => e,
  );
  const url = (error as { url?: string } | null)?.url;
  if (!url) throw new Error("expected a redirect");
  return new URL(url, "https://members.example.com");
}

/** The redirect with the email itself removed, so two emails can be compared. */
function withoutEmail(url: URL): string {
  const params = new URLSearchParams(url.search);
  params.delete("email");
  return `${url.pathname}?${params.toString()}`;
}

beforeEach(() => {
  sb.otpCalls = [];
  sb.verifyCalls = [];
  sb.otpError = null;
  claim.claimMemberships.mockClear();
});

describe("sendEmailCode", () => {
  it("'Send a new code' stays on the code step and confirms the new code", async () => {
    const url = await redirectOf(sendEmailCode(form({ email: "ana@example.com", resend: "1", next: "/o/x" })));
    expect(url.searchParams.get("step")).toBe("code");
    expect(url.searchParams.get("resent")).toBe("1");
    expect(url.searchParams.get("next")).toBe("/o/x");
  });

  it("'Send a new code' too soon stays on the code step with the wait message", async () => {
    sb.otpError = { status: 429, message: "For security purposes, you can only request this after 42 seconds." };
    const url = await redirectOf(sendEmailCode(form({ email: "ana@example.com", resend: "1" })));
    expect(url.searchParams.get("step")).toBe("code");
    expect(url.searchParams.get("error")).toBe("rate");
    expect(url.search).not.toContain("security");
  });

  it("shows the same 'code sent' step whether or not the email has an account", async () => {
    const existing = await redirectOf(sendEmailCode(form({ email: "ana@example.com", next: "/o/x" })));
    const unknown = await redirectOf(sendEmailCode(form({ email: "nobody.yet@example.com", next: "/o/x" })));
    expect(withoutEmail(existing)).toBe(withoutEmail(unknown));
    expect(existing.searchParams.get("step")).toBe("code");
    expect(existing.searchParams.has("error")).toBe(false);
    expect(sb.otpCalls.every((call) => call.options?.shouldCreateUser === true)).toBe(true);
  });

  it("maps every Supabase failure to a generic message without its details", async () => {
    sb.otpError = { status: 500, message: "User ana@example.com is banned" };
    const url = await redirectOf(sendEmailCode(form({ email: "ana@example.com" })));
    expect(url.searchParams.get("error")).toBe("send");
    expect(url.search).not.toContain("banned");

    sb.otpError = { status: 429, message: "rate limit" };
    expect((await redirectOf(sendEmailCode(form({ email: "ana@example.com" })))).searchParams.get("error")).toBe("rate");
  });

  it("validates the email on the server and never calls Supabase for bad input", async () => {
    for (const email of ["", "not-an-email", `${"a".repeat(250)}@example.com`]) {
      const url = await redirectOf(sendEmailCode(form({ email })));
      expect(url.searchParams.get("error"), email).toBe("email");
    }
    const outsider = await redirectOf(sendEmailCode(form({ email: "someone@evil.example" })));
    expect(outsider.searchParams.get("error")).toBe("domain");
    expect(sb.otpCalls).toHaveLength(0);
  });

  it("normalizes the email and drops an external next path", async () => {
    const url = await redirectOf(sendEmailCode(form({ email: "  Ana@Example.COM ", next: "https://evil.example" })));
    expect(sb.otpCalls[0]?.email).toBe("ana@example.com");
    expect(url.searchParams.get("next")).toBe("/");
  });
});

describe("verifyEmailCode", () => {
  it("shows the same 'wrong code' message whether or not the email has an account", async () => {
    const existing = await redirectOf(verifyEmailCode(form({ email: "ana@example.com", code: "000000" })));
    const unknown = await redirectOf(verifyEmailCode(form({ email: "nobody.yet@example.com", code: "000000" })));
    expect(withoutEmail(existing)).toBe(withoutEmail(unknown));
    expect(existing.searchParams.get("error")).toBe("code");
    expect(existing.search).not.toContain("invalid");
    expect(claim.claimMemberships).not.toHaveBeenCalled();
  });

  it("rejects malformed codes on the server without calling Supabase", async () => {
    for (const code of ["", "12345", "abcdef", "12345678901"]) {
      const url = await redirectOf(verifyEmailCode(form({ email: "ana@example.com", code })));
      expect(url.searchParams.get("error"), code).toBe("code_format");
      expect(url.searchParams.get("step"), code).toBe("code");
    }
    expect(sb.verifyCalls).toHaveLength(0);
  });

  it("accepts a pasted code with a dash", async () => {
    const url = await redirectOf(verifyEmailCode(form({ email: "ana@example.com", code: "123-456" })));
    expect(url.pathname).toBe("/");
    expect(sb.verifyCalls[0]?.token).toBe(VALID_CODE);
  });

  it("signs in with a valid code, claims memberships and redirects only on this site", async () => {
    const url = await redirectOf(verifyEmailCode(form({ email: "ana@example.com", code: "123 456", next: "/profile" })));
    expect(url.pathname).toBe("/profile");
    expect(claim.claimMemberships).toHaveBeenCalledOnce();

    const external = await redirectOf(
      verifyEmailCode(form({ email: "ana@example.com", code: VALID_CODE, next: "/\t/evil.example" })),
    );
    expect(external.origin).toBe("https://members.example.com");
    expect(external.pathname).toBe("/");
  });
});
