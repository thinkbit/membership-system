import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";

/*
 * MEM-02-3 security check: every officer page and server action under /o/[slug] answers a caller
 * without the right org role with HTTP 403 (Next's forbidden()), on the server, before it reads or
 * writes anything. Before this stage the pages redirected to /forbidden (HTTP 307, then 200) and
 * the organization settings actions returned a normal form message.
 *
 * 2FA: every one of them loads the org through getOrganizationBySlug(), which sends officers
 * without a passed 2FA to /mfa first (tested in src/lib/auth/guards.server.test.ts).
 */

const ORG_ID = "a0000000-0000-4000-8000-000000000001";
const MEMBER_ID = "d0000000-0000-4000-8000-000000000001";
const LEVEL_ID = "c0000000-0000-4000-8000-000000000011";

const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT;${url}`), { url });
  }),
  forbidden: vi.fn((): never => {
    throw Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;403"), { status: 403 });
  }),
  notFound: vi.fn((): never => {
    throw Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;404"), { status: 404 });
  }),
}));
vi.mock("next/navigation", () => nav);
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/env", () => ({ getAllowedEmailDomain: () => "example.com" }));

vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => ({ id: "u1", email: "ana@example.com", name: "Ana", avatarUrl: null, role: "member" })),
}));

const current = vi.hoisted(() => ({ access: "member" as string | null }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string) =>
    current.access === null
      ? null
      : ({
          id: ORG_ID,
          slug,
          name: "Sample Alumni",
          logoPath: null,
          primaryColor: null,
          settings: { membership_year: "calendar", grace_days: 30, directory_enabled: false, plan: "free" },
          access: current.access,
        } as OrgSummary),
  ),
  accessLabel: (access: string) => access,
}));

/** Any data read or write after the guard is a failure: record it. */
const touched = vi.hoisted(() => ({ calls: [] as string[] }));
function record(name: string) {
  return vi.fn(async () => {
    touched.calls.push(name);
    return null;
  });
}
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => {
    touched.calls.push("createClient");
    return new Proxy({}, { get: () => () => ({}) });
  }),
}));
vi.mock("@/lib/levels", () => ({ getOrgLevel: record("getOrgLevel"), getOrgLevels: record("getOrgLevels") }));
vi.mock("@/lib/members", () => ({ getMember: record("getMember"), listMembers: record("listMembers") }));
vi.mock("@/lib/org-officers", () => ({ getOrgOfficers: record("getOrgOfficers"), getPendingInvites: record("getPendingInvites") }));
vi.mock("@/lib/audit-log", () => ({ getAuditPage: record("getAuditPage") }));
vi.mock("@/lib/org-logo", () => ({ getOrgLogoUrl: () => null, ORG_LOGO_BUCKET: "org-logos" }));

const params = (extra: Record<string, string> = {}) => Promise.resolve({ slug: "sample-alumni", ...extra });
const searchParams = Promise.resolve({});

type PageCall = () => Promise<unknown>;

async function pages(): Promise<Record<string, { allowed: OrgAccess[]; call: PageCall }>> {
  const settings = (await import("./settings/page")).default;
  const setup = (await import("./setup/page")).default;
  const members = (await import("./members/page")).default;
  const member = (await import("./members/[memberId]/page")).default;
  const newLevel = (await import("./levels/new/page")).default;
  const editLevel = (await import("./levels/[levelId]/edit/page")).default;
  const applications = (await import("./applications/page")).default;
  const audit = (await import("./audit/page")).default;
  /* eslint-disable @typescript-eslint/no-explicit-any -- page props are built by Next; the guard only reads params */
  return {
    "/o/[slug]/settings": { allowed: ["owner", "admin"], call: () => settings({ params: params(), searchParams } as any) },
    "/o/[slug]/setup": { allowed: ["owner", "admin"], call: () => setup({ params: params(), searchParams } as any) },
    "/o/[slug]/members": {
      allowed: ["owner", "admin", "treasurer", "platform_admin"],
      call: () => members({ params: params(), searchParams } as any),
    },
    "/o/[slug]/members/[memberId]": {
      allowed: ["owner", "admin", "treasurer", "platform_admin"],
      call: () => member({ params: params({ memberId: MEMBER_ID }) } as any),
    },
    "/o/[slug]/levels/new": { allowed: ["owner", "admin"], call: () => newLevel({ params: params() } as any) },
    "/o/[slug]/levels/[levelId]/edit": {
      allowed: ["owner", "admin"],
      call: () => editLevel({ params: params({ levelId: LEVEL_ID }) } as any),
    },
    "/o/[slug]/applications": {
      allowed: ["owner", "admin", "platform_admin"],
      call: () => applications({ params: params(), searchParams } as any),
    },
    // MEM-02-5: the audit log is the owner's only.
    "/o/[slug]/audit": { allowed: ["owner"], call: () => audit({ params: params(), searchParams } as any) },
  };
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

async function statusOf(call: () => Promise<unknown>): Promise<number | string | null> {
  try {
    await call();
    return null;
  } catch (error) {
    const e = error as { status?: number; url?: string };
    return e.status ?? (e.url ? `redirect ${e.url}` : String(error));
  }
}

const DENIED_ACCESS: OrgAccess[] = ["owner", "admin", "treasurer", "member", "platform_admin"];

beforeEach(() => {
  touched.calls = [];
  current.access = "member";
});

describe("officer pages answer HTTP 403 to roles without access", async () => {
  const all = await pages();
  for (const [route, page] of Object.entries(all)) {
    for (const access of DENIED_ACCESS.filter((a) => !page.allowed.includes(a))) {
      it(`${route} as ${access}`, async () => {
        current.access = access;
        expect(await statusOf(page.call)).toBe(403);
        expect(touched.calls).toEqual([]);
      });
    }
    it(`${route} as an outsider is a 404`, async () => {
      current.access = null;
      expect(await statusOf(page.call)).toBe(404);
    });
  }
});

describe("organization settings actions answer HTTP 403 to roles without access", async () => {
  const { inviteOfficer, saveBranding, saveMembershipYear } = await import("./actions");
  const form = (values: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) data.set(key, value);
    return data;
  };
  const actions: Record<string, () => Promise<unknown>> = {
    saveBranding: () => saveBranding("sample-alumni", "settings", {}, form({ name: "Hacked", primary_color: "#000000" })),
    saveMembershipYear: () =>
      saveMembershipYear("sample-alumni", "settings", {}, form({ membership_year: "calendar", grace_days: "30" })),
    inviteOfficer: () => inviteOfficer("sample-alumni", {}, form({ email: "new.officer@example.com", role: "admin" })),
  };

  for (const [name, call] of Object.entries(actions)) {
    for (const access of ["treasurer", "member", "platform_admin"] as const) {
      it(`${name} as ${access}`, async () => {
        current.access = access;
        expect(await statusOf(call)).toBe(403);
        expect(touched.calls).toEqual([]);
      });
    }
    it(`${name} for an org the caller is not part of`, async () => {
      current.access = null;
      expect(await statusOf(call)).toBe(403);
      expect(touched.calls).toEqual([]);
    });
  }

  it("rejects a non-string slug sent back by a crafted request", async () => {
    current.access = "owner";
    const crafted = saveMembershipYear as unknown as (...args: unknown[]) => Promise<unknown>;
    expect(await statusOf(() => crafted({ slug: "sample-alumni" }, "settings", {}, form({})))).toBe(403);
    expect(touched.calls).toEqual([]);
  });
});
