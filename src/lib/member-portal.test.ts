import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The member portal loaders (MEM-08) must only ever return the caller's own membership: an org
 * officer can read every member of their org through RLS, so every query also filters on
 * members.profile_id = the signed-in user. Supabase is a fake that records the filters.
 */

const USER_ID = "b0000000-0000-4000-8000-000000000005";
const ORG = "a0000000-0000-4000-8000-000000000001";
const MEMBER = "e0000000-0000-4000-8000-000000000005";
const OTHER_MEMBER = "e0000000-0000-4000-8000-000000000099";
const LEVEL = "c0000000-0000-4000-8000-000000000011";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));
vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => ({ id: "b0000000-0000-4000-8000-000000000005", email: "ana@example.com", name: "Ana", avatarUrl: null, role: "member" })),
}));

type Query = { table: string; filters: [string, string, unknown][] };

const db = vi.hoisted(() => ({
  queries: [] as Query[],
  members: [] as Record<string, unknown>[],
  invoices: [] as Record<string, unknown>[],
}));

function matches(row: Record<string, unknown>, filters: Query["filters"]): boolean {
  return filters.every(([op, column, value]) =>
    op === "in" ? (value as unknown[]).includes(row[column]) : row[column] === value,
  );
}

function fakeClient() {
  return {
    from(table: string) {
      const query: Query = { table, filters: [] };
      db.queries.push(query);
      const rows = (): Record<string, unknown>[] => {
        if (table === "members") return db.members;
        if (table === "invoices") return db.invoices;
        if (table === "organizations") return [{ id: ORG, name: "Sample Alumni Association", slug: "sample-alumni", logo_path: null, primary_color: "#0f766e" }];
        if (table === "membership_levels") return [{ id: LEVEL, org_id: ORG, name: "Regular" }];
        return [];
      };
      const result = () => ({ data: rows().filter((r) => matches(r, query.filters)), error: null });
      const builder = {
        select: () => builder,
        order: () => builder,
        eq(column: string, value: unknown) {
          query.filters.push(["eq", column, value]);
          return builder;
        },
        in(column: string, values: unknown[]) {
          query.filters.push(["in", column, values]);
          return builder;
        },
        async maybeSingle() {
          const { data } = result();
          return { data: data[0] ?? null, error: null };
        },
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve(result()).then(resolve);
        },
      };
      return builder;
    },
  };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fakeClient()) }));

const { getMyOpenInvoices, getMyPortalMembership, getMyPortalMemberships } = await import("./member-portal");

const member = (id: string, profileId: string | null) => ({
  id,
  org_id: ORG,
  level_id: LEVEL,
  member_no: "SAA-00001",
  full_name: "Ana Sample",
  status: "active",
  joined_on: "2026-01-15",
  expires_on: "2099-01-15",
  profile_id: profileId,
});

beforeEach(() => {
  db.queries = [];
  // What an officer's RLS would return: their own row and another member's row.
  db.members = [member(MEMBER, USER_ID), member(OTHER_MEMBER, null)];
  db.invoices = [
    { id: "i1", org_id: ORG, member_id: MEMBER, invoice_no: "INV-1", amount_centavos: 125050, status: "open", due_on: "2027-01-01" },
    { id: "i2", org_id: ORG, member_id: MEMBER, invoice_no: "INV-2", amount_centavos: 50000, status: "open", due_on: "2027-02-01" },
    { id: "i3", org_id: ORG, member_id: OTHER_MEMBER, invoice_no: "INV-3", amount_centavos: 70000, status: "open", due_on: "2027-01-01" },
  ];
});

describe("getMyPortalMembership", () => {
  it("returns the caller's own membership with its open dues", async () => {
    const m = await getMyPortalMembership(MEMBER);
    expect(m?.memberId).toBe(MEMBER);
    expect(m?.summary.levelName).toBe("Regular");
    expect(m?.summary.openDues).toEqual({ totalCentavos: 175050, count: 2, formatted: "₱1,750.50" });
    expect(db.queries[0]).toEqual({
      table: "members",
      filters: [
        ["eq", "id", MEMBER],
        ["eq", "profile_id", USER_ID],
      ],
    });
  });

  it("returns null for another member's id even when RLS would show the row", async () => {
    expect(await getMyPortalMembership(OTHER_MEMBER)).toBeNull();
  });

  it("returns null for a malformed id without querying", async () => {
    for (const id of ["123", "../admin", "", `${MEMBER}' or 1=1`]) {
      expect(await getMyPortalMembership(id)).toBeNull();
    }
    expect(db.queries).toHaveLength(0);
  });
});

describe("getMyPortalMemberships", () => {
  it("lists only rows linked to the caller", async () => {
    const list = await getMyPortalMemberships();
    expect(list.map((m) => m.memberId)).toEqual([MEMBER]);
    expect(db.queries[0].filters).toEqual([["eq", "profile_id", USER_ID]]);
  });
});

describe("getMyOpenInvoices", () => {
  it("reads only that membership's open invoices", async () => {
    const invoices = await getMyOpenInvoices({ memberId: MEMBER, orgId: ORG });
    expect(invoices.map((i) => i.invoiceNo)).toEqual(["INV-1", "INV-2"]);
    expect(db.queries[0].filters).toEqual([
      ["eq", "org_id", ORG],
      ["eq", "member_id", MEMBER],
      ["eq", "status", "open"],
    ]);
  });
});
