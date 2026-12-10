import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * Server-side guards (MEM-02-3): requireUser/requireRole (platform role), requireOfficerMfa and
 * getOrganizationBySlug (org officers must have passed 2FA). Supabase is a fake whose answers are
 * set per test; redirect() throws like the real one so a guard that forgets to stop shows up.
 */

const ORG_ID = "a0000000-0000-4000-8000-000000000001";
const USER_ID = "b0000000-0000-4000-8000-000000000009";

vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT;${url}`), { url });
  }),
}));
vi.mock("next/navigation", () => nav);
vi.mock("@/lib/env", () => ({ getAllowedEmailDomain: () => "example.com" }));

type Factor = { id: string; factor_type: string; status: string };

const state = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; factors?: Factor[]; user_metadata?: Record<string, unknown> },
  platformRole: null as string | null,
  orgRole: null as string | null,
  isMember: false,
  aal: "aal1" as string,
}));

function result(data: unknown) {
  return { data, error: null };
}

function fakeClient() {
  return {
    auth: {
      getUser: async () => result({ user: state.user }),
      getClaims: async () => result({ claims: { sub: state.user?.id, aal: state.aal } }),
    },
    from(table: string) {
      const builder = {
        select: () => builder,
        eq: () => builder,
        in: () => builder,
        order: () => builder,
        limit: () => builder,
        async maybeSingle() {
          if (table === "user_roles") return result(state.platformRole ? { role: state.platformRole } : null);
          if (table === "organizations") return result({ id: ORG_ID, slug: "sample-alumni", name: "Sample Alumni", logo_path: null, primary_color: null, settings: {} });
          if (table === "org_roles") return result(state.orgRole ? { role: state.orgRole } : null);
          if (table === "members") return result(state.isMember ? { id: "m1" } : null);
          return result(null);
        },
        then(resolve: (value: unknown) => void) {
          // Awaited list queries (getOfficerMfaStatus reads org_roles with .limit(1)).
          resolve(result(table === "org_roles" && state.orgRole ? [{ role: state.orgRole }] : []));
        },
      };
      return builder;
    },
    rpc: async () => result(null),
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fakeClient()) }));

const { requireRole, requireUser } = await import("./session");
const { getOfficerMfaStatus, requireOfficerMfa } = await import("./mfa");
const { getOrganizationBySlug } = await import("@/lib/orgs");

const TOTP: Factor = { id: "f1", factor_type: "totp", status: "verified" };

async function redirectOf(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    const url = (error as { url?: string }).url;
    if (!url) throw error;
    return url;
  }
}

beforeEach(() => {
  state.user = { id: USER_ID, email: "ana@example.com", factors: [] };
  state.platformRole = null;
  state.orgRole = null;
  state.isMember = false;
  state.aal = "aal1";
  nav.redirect.mockClear();
});

describe("requireUser / requireRole (platform role)", () => {
  it("sends a signed-out visitor to /login", async () => {
    state.user = null;
    expect(await redirectOf(requireUser())).toBe("/login");
    expect(await redirectOf(requireRole("member"))).toBe("/login");
  });

  it("signs out an account outside the company domain", async () => {
    state.user = { id: USER_ID, email: "ana@evil.example" };
    expect(await redirectOf(requireUser())).toBe("/login");
  });

  it("lets a member through member checks and blocks them from admin checks", async () => {
    expect((await requireRole("member")).role).toBe("member");
    expect(await redirectOf(requireRole("admin"))).toBe("/forbidden");
  });

  it("an org officer is still a plain member at platform level", async () => {
    state.orgRole = "owner";
    expect(await redirectOf(requireRole("admin"))).toBe("/forbidden");
  });

  it("lets a platform admin through admin checks", async () => {
    state.platformRole = "admin";
    expect((await requireRole("admin")).role).toBe("admin");
    expect((await requireRole(["member"])).role).toBe("admin");
  });

  it("treats an unknown user_roles value as member", async () => {
    state.platformRole = "superuser";
    expect(await redirectOf(requireRole("admin"))).toBe("/forbidden");
  });
});

describe("requireOfficerMfa", () => {
  it("sends an officer without an authenticator app to setup, keeping where they were going", async () => {
    expect(await redirectOf(requireOfficerMfa("/o/sample-alumni"))).toBe("/mfa/setup?next=%2Fo%2Fsample-alumni");
  });

  it("sends an enrolled officer whose session has not passed 2FA to verify", async () => {
    state.user!.factors = [TOTP];
    expect(await redirectOf(requireOfficerMfa("/o/sample-alumni"))).toBe("/mfa/verify?next=%2Fo%2Fsample-alumni");
  });

  it("does not count an unverified factor", async () => {
    state.user!.factors = [{ ...TOTP, status: "unverified" }];
    state.aal = "aal2";
    expect(await redirectOf(requireOfficerMfa("/o/sample-alumni"))).toMatch(/^\/mfa\/setup/);
  });

  it("lets an officer with a passed 2FA through", async () => {
    state.user!.factors = [TOTP];
    state.aal = "aal2";
    expect(await redirectOf(requireOfficerMfa("/o/sample-alumni"))).toBeNull();
  });
});

describe("getOfficerMfaStatus", () => {
  it.each(["owner", "admin", "treasurer"])("%s must enrol", async (role) => {
    state.orgRole = role;
    expect((await getOfficerMfaStatus()).step).toBe("enrol");
  });

  it("a member without an officer role is never asked", async () => {
    expect((await getOfficerMfaStatus()).step).toBe("not_required");
  });
});

describe("getOrganizationBySlug: officers need 2FA on every org page and action", () => {
  it.each(["owner", "admin", "treasurer"])("%s without 2FA is sent to 2FA setup", async (role) => {
    state.orgRole = role;
    expect(await redirectOf(getOrganizationBySlug("sample-alumni"))).toBe("/mfa/setup?next=%2Fo%2Fsample-alumni");
  });

  it.each(["owner", "admin", "treasurer"])("%s with an aal1 session is sent to verify", async (role) => {
    state.orgRole = role;
    state.user!.factors = [TOTP];
    expect(await redirectOf(getOrganizationBySlug("sample-alumni"))).toBe("/mfa/verify?next=%2Fo%2Fsample-alumni");
  });

  it.each(["owner", "admin", "treasurer"])("%s with 2FA passed gets the org with their role", async (role) => {
    state.orgRole = role;
    state.user!.factors = [TOTP];
    state.aal = "aal2";
    expect((await getOrganizationBySlug("sample-alumni"))?.access).toBe(role);
  });

  it("a claimed member gets member access without 2FA", async () => {
    state.isMember = true;
    expect((await getOrganizationBySlug("sample-alumni"))?.access).toBe("member");
  });

  it("a platform admin gets read-only access without 2FA", async () => {
    state.platformRole = "admin";
    expect((await getOrganizationBySlug("sample-alumni"))?.access).toBe("platform_admin");
  });

  it("an outsider and a malformed slug get null (404)", async () => {
    expect(await getOrganizationBySlug("sample-alumni")).toBeNull();
    expect(await getOrganizationBySlug("../../etc")).toBeNull();
  });
});
