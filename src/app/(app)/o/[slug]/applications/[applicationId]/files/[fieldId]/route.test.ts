import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";

/*
 * Tests for the applicant file download route (MEM-04-5): only the org's owners and admins get a
 * signed link, and only for the file the application itself names for that field.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const ORG_B = "a0000000-0000-4000-8000-000000000002";
const APP = "e5000000-0000-4000-8000-000000000001";
const OTHER_APP = "e5000000-0000-4000-8000-000000000002";
const DIPLOMA = "d0000000-0000-4000-8000-000000000013";
const COURSE = "d0000000-0000-4000-8000-000000000011";
const PATH = `${ORG_A}/applications/${APP}/${DIPLOMA}.pdf`;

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

const session = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => {
    if (!session.signedIn) nav.redirect("/login");
    return { id: "b0000000-0000-4000-8000-000000000001" };
  }),
}));

const orgs = vi.hoisted(() => ({ bySlug: new Map<string, OrgSummary>() }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string) => orgs.bySlug.get(slug) ?? null),
}));

const db = vi.hoisted(() => ({
  applications: [] as { id: string; org_id: string; answers: unknown }[],
  signError: null as { message: string } | null,
  signed: [] as { bucket: string; path: string; seconds: number; options: unknown }[],
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from() {
      const filters: Record<string, unknown> = {};
      const builder = {
        select: () => builder,
        eq(column: string, value: unknown) {
          filters[column] = value;
          return builder;
        },
        async maybeSingle() {
          const row = db.applications.find((a) => a.id === filters.id && a.org_id === filters.org_id);
          return { data: row ? { answers: row.answers } : null, error: null };
        },
      };
      return builder;
    },
    storage: {
      from(bucket: string) {
        return {
          async createSignedUrl(path: string, seconds: number, options: unknown) {
            if (db.signError) return { data: null, error: db.signError };
            db.signed.push({ bucket, path, seconds, options });
            return { data: { signedUrl: `https://storage.example.com/signed/${path}?token=t` }, error: null };
          },
        };
      },
    },
  })),
}));

const { GET } = await import("./route");

function org(slug: string, id: string, access: OrgAccess): OrgSummary {
  return {
    id,
    slug,
    name: slug,
    logoPath: null,
    primaryColor: null,
    settings: { membership_year: "calendar", grace_days: 30, directory_enabled: false, plan: "free" },
    access,
  };
}

async function call(params: { slug?: string; applicationId?: string; fieldId?: string } = {}) {
  const ctx = {
    params: Promise.resolve({ slug: "org-a", applicationId: APP, fieldId: DIPLOMA, ...params }),
  } as Parameters<typeof GET>[1];
  try {
    const response = await GET(new Request("http://localhost/x") as Parameters<typeof GET>[0], ctx);
    return { status: response.status, location: response.headers.get("location"), headers: response.headers };
  } catch (error) {
    const signal = error as { url?: string; status?: number };
    if (signal.status) return { status: signal.status };
    if (signal.url) return { redirect: signal.url };
    throw error;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  session.signedIn = true;
  orgs.bySlug = new Map([
    ["org-a", org("org-a", ORG_A, "owner")],
    ["org-b", org("org-b", ORG_B, "owner")],
  ]);
  db.applications = [
    { id: APP, org_id: ORG_A, answers: { [DIPLOMA]: PATH, [COURSE]: "BS Biology" } },
    { id: OTHER_APP, org_id: ORG_A, answers: { [DIPLOMA]: PATH } },
  ];
  db.signError = null;
  db.signed = [];
});

describe("applicant file download", () => {
  it.each(["owner", "admin"] as const)("redirects an %s to a short-lived signed download link", async (access) => {
    orgs.bySlug.set("org-a", org("org-a", ORG_A, access));
    const result = await call();
    expect(result).toMatchObject({ status: 303, location: `https://storage.example.com/signed/${PATH}?token=t` });
    expect(db.signed).toEqual([{ bucket: "custom-field-files", path: PATH, seconds: 60, options: { download: true } }]);
    expect("headers" in result && result.headers?.get("cache-control")).toBe("no-store");
  });

  it.each(["treasurer", "member", "platform_admin"] as const)("returns 403 to a %s", async (access) => {
    orgs.bySlug.set("org-a", org("org-a", ORG_A, access));
    expect(await call()).toEqual({ status: 403 });
    expect(db.signed).toEqual([]);
  });

  it("returns 403 outside the org and sends signed-out visitors to log in", async () => {
    expect(await call({ slug: "unknown" })).toEqual({ status: 403 });
    session.signedIn = false;
    expect(await call()).toEqual({ redirect: "/login" });
    expect(db.signed).toEqual([]);
  });

  it("does not open another org's application through this org's URL", async () => {
    expect(await call({ slug: "org-b" })).toEqual({ status: 404 });
    expect(db.signed).toEqual([]);
  });

  it("only signs the path the application names for that field", async () => {
    // OTHER_APP's answer points at APP's file: refused, the path must be its own.
    expect(await call({ applicationId: OTHER_APP })).toEqual({ status: 404 });
    // A text answer is not a file.
    expect(await call({ fieldId: COURSE })).toEqual({ status: 404 });
    expect(db.signed).toEqual([]);
  });

  it.each([{ applicationId: "x" }, { fieldId: "../../etc" }])("returns 404 for malformed ids %j", async (params) => {
    expect(await call(params)).toEqual({ status: 404 });
  });

  it("returns 404 when the file never arrived", async () => {
    db.signError = { message: "Object not found" };
    expect(await call()).toEqual({ status: 404 });
  });
});
