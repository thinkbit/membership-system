import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";

/*
 * MEM-09-3 security check: every Communications page under /o/[slug] answers a caller without the
 * right org role with HTTP 403 before it reads anything. Templates and announcements are for
 * owners and admins; the outbox is also readable (read-only) by platform admins. Treasurers and
 * members get 403 everywhere. Someone outside the org gets 404.
 */

const ID = "e9000000-0000-4000-8000-000000000001";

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

vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => ({ id: "u1", email: "mem09.viewer@example.com", name: "Viewer", avatarUrl: null, role: "member" })),
}));

const current = vi.hoisted(() => ({ access: "member" as string | null }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string) =>
    current.access === null
      ? null
      : ({
          id: "a0000000-0000-4000-8000-000000000001",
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

/** Any data read after the guard is a failure: record it. */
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
vi.mock("@/lib/communications", () => ({
  MEMBER_OPTIONS_LIMIT: 1000,
  CommunicationsLoadError: class extends Error {},
  getEmailTemplates: record("getEmailTemplates"),
  getEmailTemplate: record("getEmailTemplate"),
  getMemberOptions: record("getMemberOptions"),
  getOutboxPage: record("getOutboxPage"),
  getOutboxRow: record("getOutboxRow"),
}));
vi.mock("@/lib/announcements", () => ({
  SENT_LOG_LIMIT: 100,
  getAnnouncements: record("getAnnouncements"),
  getAnnouncement: record("getAnnouncement"),
  getSegmentMembers: record("getSegmentMembers"),
  batchOptions: () => [],
}));
vi.mock("@/lib/levels", () => ({ getOrgLevel: record("getOrgLevel"), getOrgLevels: record("getOrgLevels") }));

const params = (extra: Record<string, string> = {}) => Promise.resolve({ slug: "sample-alumni", ...extra });
const searchParams = Promise.resolve({});

const MANAGERS: OrgAccess[] = ["owner", "admin"];
const OUTBOX_READERS: OrgAccess[] = ["owner", "admin", "platform_admin"];
const ALL: OrgAccess[] = ["owner", "admin", "treasurer", "member", "platform_admin"];

async function pages(): Promise<Record<string, { allowed: OrgAccess[]; call: () => Promise<unknown> }>> {
  const templates = (await import("./templates/page")).default;
  const newTemplate = (await import("./templates/new/page")).default;
  const template = (await import("./templates/[templateId]/page")).default;
  const outbox = (await import("./outbox/page")).default;
  const outboxEmail = (await import("./outbox/[outboxId]/page")).default;
  const announcements = (await import("./announcements/page")).default;
  const newAnnouncement = (await import("./announcements/new/page")).default;
  const announcement = (await import("./announcements/[announcementId]/page")).default;
  /* eslint-disable @typescript-eslint/no-explicit-any -- page props are built by Next; the guard only reads params */
  return {
    "/o/[slug]/templates": { allowed: MANAGERS, call: () => templates({ params: params(), searchParams } as any) },
    "/o/[slug]/templates/new": { allowed: MANAGERS, call: () => newTemplate({ params: params() } as any) },
    "/o/[slug]/templates/[templateId]": { allowed: MANAGERS, call: () => template({ params: params({ templateId: ID }) } as any) },
    "/o/[slug]/outbox": { allowed: OUTBOX_READERS, call: () => outbox({ params: params(), searchParams } as any) },
    "/o/[slug]/outbox/[outboxId]": { allowed: OUTBOX_READERS, call: () => outboxEmail({ params: params({ outboxId: ID }) } as any) },
    "/o/[slug]/announcements": { allowed: MANAGERS, call: () => announcements({ params: params(), searchParams } as any) },
    "/o/[slug]/announcements/new": { allowed: MANAGERS, call: () => newAnnouncement({ params: params() } as any) },
    "/o/[slug]/announcements/[announcementId]": {
      allowed: MANAGERS,
      call: () => announcement({ params: params({ announcementId: ID }), searchParams } as any),
    },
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

beforeEach(() => {
  touched.calls = [];
  current.access = "member";
});

describe("Communications pages answer HTTP 403 to roles without access", async () => {
  const all = await pages();
  for (const [route, page] of Object.entries(all)) {
    for (const access of ALL.filter((a) => !page.allowed.includes(a))) {
      it(`${route} as ${access}`, async () => {
        current.access = access;
        expect(await statusOf(page.call)).toBe(403);
        expect(touched.calls).toEqual([]);
      });
    }
    it(`${route} as an outsider is a 404`, async () => {
      current.access = null;
      expect(await statusOf(page.call)).toBe(404);
      expect(touched.calls).toEqual([]);
    });
    it(`${route} lets ${page.allowed.join(", ")} past the role check`, async () => {
      for (const access of page.allowed) {
        current.access = access;
        // The fakes return no data, so detail pages end in 404 (not found), never 403.
        expect(await statusOf(page.call)).not.toBe(403);
      }
    });
  }
});
