import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseDirectoryQuery } from "@/lib/domain/member-directory";
import type { PortalMembership } from "@/lib/member-portal";

/*
 * MEM-08-5 loaders. Supabase is a fake that records every call: the directory lists must come only
 * from member_directory() / public_directory() (never a direct read of other members' rows), with
 * the org taken from the caller's own membership and the search and filters already validated.
 */

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T,>(fn: T) => fn,
}));

const USER_ID = "b0000000-0000-4000-8000-000000000005";
const ORG = "a0000000-0000-4000-8000-000000000001";
const MEMBER = "e0000000-0000-4000-8000-000000000005";
const LEVEL = "c0000000-0000-4000-8000-000000000011";

vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => ({ id: USER_ID, email: "ana@example.com", name: "Ana", avatarUrl: null, role: "member" })),
}));

const portal = vi.hoisted(() => ({ membership: null as PortalMembership | null }));
vi.mock("@/lib/member-portal", () => ({
  getMyPortalMembership: vi.fn(async (id: string) => (portal.membership?.memberId === id ? portal.membership : null)),
}));

const publicOrg = vi.hoisted(() => ({ known: true }));
vi.mock("@/lib/public-org", () => ({
  getPublicOrganization: vi.fn(async (slug: string) =>
    publicOrg.known && slug === "sample-alumni" ? { slug, name: "Sample Alumni Association", logoPath: null, primaryColor: null } : null,
  ),
}));

type Call = { kind: "rpc" | "from"; name: string; args?: unknown; filters?: [string, unknown][] };

const db = vi.hoisted(() => ({
  calls: [] as Call[],
  rpcResult: { data: null as unknown, error: null as { code: string; message: string } | null },
  memberRow: { directory_opt_in: true, directory_fields: ["level", "custom:d0000000-0000-4000-8000-000000000012", "email"] } as
    | { directory_opt_in: boolean; directory_fields: string[] }
    | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    rpc: vi.fn(async (name: string, args: unknown) => {
      db.calls.push({ kind: "rpc", name, args });
      return db.rpcResult;
    }),
    from(table: string) {
      const call: Call = { kind: "from", name: table, filters: [] };
      db.calls.push(call);
      const builder = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        eq(column: string, value: unknown) {
          call.filters!.push([column, value]);
          return builder;
        },
        async maybeSingle() {
          return { data: table === "members" ? db.memberRow : null, error: null };
        },
        then(resolve: (v: unknown) => void) {
          if (table === "custom_fields") {
            resolve({
              data: [
                { id: "d0000000-0000-4000-8000-000000000011", label: "Course / Degree", field_type: "text", show_in_directory: true },
                { id: "d0000000-0000-4000-8000-000000000012", label: "Shirt size", field_type: "choice", show_in_directory: false },
              ],
              error: null,
            });
          } else {
            resolve({ data: [{ slug: "sample-alumni", name: "Sample Alumni Association" }], error: null });
          }
        },
      };
      return builder;
    },
  })),
}));

const { getMemberDirectory, getMyDirectorySettings, getPublicDirectory, getPublicDirectoryOrgs, DirectoryLoadError } = await import(
  "./member-directory"
);

function membership(overrides: Partial<PortalMembership> & { status?: PortalMembership["summary"]["status"] } = {}): PortalMembership {
  const { status = "active", ...rest } = overrides;
  return {
    memberId: MEMBER,
    orgId: ORG,
    orgName: "Sample Alumni Association",
    orgSlug: "sample-alumni",
    orgLogoPath: null,
    orgColor: null,
    memberNo: "SAA-00001",
    fullName: "Ana Sample",
    joinedOn: "2026-01-15",
    directoryEnabled: true,
    summary: {
      status,
      statusLabel: "Active",
      levelName: "Regular",
      expiresOn: "2027-06-30",
      daysUntilExpiry: 200,
      expiryText: "200 days left",
      expiryTone: "ok",
      openDues: { totalCentavos: 0, count: 0, formatted: "₱0.00" },
    },
    ...rest,
  };
}

const PAGE = {
  total: 1,
  page: 1,
  page_size: 24,
  entries: [{ name: "Ben Sample", email: "ben.sample@example.com", phone: "0917 000 0006", level: "Regular" }],
  levels: [{ id: LEVEL, name: "Regular" }],
  batches: [],
};

beforeEach(() => {
  db.calls = [];
  db.rpcResult = { data: PAGE, error: null };
  portal.membership = membership();
  publicOrg.known = true;
});

describe("getMemberDirectory", () => {
  it("does not call the database when the org has the directory off", async () => {
    expect(await getMemberDirectory(membership({ directoryEnabled: false }), parseDirectoryQuery({}))).toEqual({ kind: "off" });
    expect(db.calls).toEqual([]);
  });

  it("does not call the database for a member not in good standing", async () => {
    for (const status of ["pending_payment", "lapsed", "suspended"] as const) {
      expect(await getMemberDirectory(membership({ status }), parseDirectoryQuery({}))).toEqual({ kind: "not_in_good_standing" });
    }
    expect(db.calls).toEqual([]);
  });

  it("asks member_directory() for the membership's own org with the validated search and filters", async () => {
    const view = await getMemberDirectory(
      membership(),
      parseDirectoryQuery({ q: " Ben ", level: LEVEL, batch: "", page: "2", org_id: "a0000000-0000-4000-8000-000000000002" }),
    );
    expect(db.calls).toEqual([
      { kind: "rpc", name: "member_directory", args: { org_id: ORG, search: "Ben", level_id: LEVEL, batch: null, page: 2 } },
    ]);
    expect(view.kind === "ok" && view.page.entries[0]).toMatchObject({ name: "Ben Sample", email: "ben.sample@example.com" });
  });

  it("maps a refusal to not-in-good-standing, null to off, and hides database errors", async () => {
    db.rpcResult = { data: null, error: { code: "42501", message: "only members in good standing" } };
    expect(await getMemberDirectory(membership(), parseDirectoryQuery({}))).toEqual({ kind: "not_in_good_standing" });
    db.rpcResult = { data: null, error: null };
    expect(await getMemberDirectory(membership(), parseDirectoryQuery({}))).toEqual({ kind: "off" });
    db.rpcResult = { data: null, error: { code: "XX000", message: "relation secret_table does not exist" } };
    await expect(getMemberDirectory(membership(), parseDirectoryQuery({}))).rejects.toThrow(DirectoryLoadError);
    await expect(getMemberDirectory(membership(), parseDirectoryQuery({}))).rejects.not.toThrow(/secret_table/);
  });
});

describe("getPublicDirectory", () => {
  it("returns null for an unknown club without calling the function", async () => {
    publicOrg.known = false;
    expect(await getPublicDirectory("sample-alumni", parseDirectoryQuery({}))).toBeNull();
    expect(db.calls).toEqual([]);
  });

  it("returns null when the club has its directory off", async () => {
    db.rpcResult = { data: null, error: null };
    expect(await getPublicDirectory("sample-alumni", parseDirectoryQuery({}))).toBeNull();
  });

  it("calls public_directory() and never passes on email or phone", async () => {
    const result = await getPublicDirectory("sample-alumni", parseDirectoryQuery({ batch: "2010" }));
    expect(db.calls).toEqual([
      { kind: "rpc", name: "public_directory", args: { org_slug: "sample-alumni", search: null, level_id: null, batch: "2010", page: 1 } },
    ]);
    expect(result?.page.entries[0]).toMatchObject({ name: "Ben Sample", level: "Regular" });
    expect(result?.page.entries[0].email).toBeUndefined();
    expect(result?.page.entries[0].phone).toBeUndefined();
  });

  it("lists only clubs with the directory on", async () => {
    expect(await getPublicDirectoryOrgs()).toEqual([{ slug: "sample-alumni", name: "Sample Alumni Association" }]);
    expect(db.calls).toEqual([{ kind: "from", name: "public_organizations", filters: [["directory_enabled", true]] }]);
  });
});

describe("getMyDirectorySettings", () => {
  it("reads the caller's own member row and drops choices no longer offered", async () => {
    const settings = await getMyDirectorySettings(MEMBER);
    expect(db.calls.find((c) => c.name === "members")?.filters).toEqual([
      ["id", MEMBER],
      ["profile_id", USER_ID],
    ]);
    expect(settings?.optIn).toBe(true);
    // Shirt size is not a directory field (show_in_directory false), so it is not kept.
    expect(settings?.fields).toEqual(["level", "email"]);
    expect(settings?.options.map((o) => o.key)).toContain("custom:d0000000-0000-4000-8000-000000000011");
  });

  it("returns null for someone else's membership", async () => {
    expect(await getMyDirectorySettings("e0000000-0000-4000-8000-000000000099")).toBeNull();
    expect(db.calls).toEqual([]);
  });
});
