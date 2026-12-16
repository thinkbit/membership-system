import { beforeEach, describe, expect, it, vi } from "vitest";

import { CSV_BOM, parseCsv } from "@/lib/domain/csv";
import type { OrgSummary } from "@/lib/orgs";

/*
 * MEM-05-3 security tests for the members CSV export route. The route is a public GET URL, so it is
 * called here the way a crafted request would be: wrong roles, another org's slug, and hand-made
 * search params. Supabase is a recorder, so the test sees exactly which columns, filters and sort
 * orders reach the database; RLS stays the backstop in the SQL tests.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const ORG_B = "a0000000-0000-4000-8000-000000000002";
const LEVEL = "c0000000-0000-4000-8000-000000000011";

const orgs = vi.hoisted(() => ({ access: "owner" as string }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string) =>
    slug === "sample-alumni"
      ? ({ id: "a0000000-0000-4000-8000-000000000001", slug, name: "Sample Alumni", access: orgs.access } as unknown as OrgSummary)
      : null,
  ),
}));
vi.mock("@/lib/levels", () => ({
  getOrgLevels: vi.fn(async () => [{ id: "c0000000-0000-4000-8000-000000000011", name: "=Regular", active: true }]),
}));

type Call = [string, ...unknown[]];
const db = vi.hoisted(() => ({
  queries: [] as { table: string; calls: Call[] }[],
  rows: [] as Record<string, unknown>[],
  error: null as { code: string; message: string } | null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from(table: string) {
      const record = { table, calls: [] as Call[] };
      db.queries.push(record);
      const builder: Record<string, unknown> = {};
      for (const method of ["select", "eq", "or", "order", "range"]) {
        builder[method] = (...args: unknown[]) => {
          record.calls.push([method, ...args]);
          return builder;
        };
      }
      builder.then = (resolve: (value: unknown) => void) =>
        resolve(db.error ? { data: null, error: db.error } : { data: db.rows, error: null });
      return builder;
    },
  }),
}));

const { GET } = await import("./route");

function call(query = "", slug = "sample-alumni") {
  return GET(new Request(`http://localhost:3000/o/${slug}/members/export${query}`), {
    params: Promise.resolve({ slug }),
  } as Parameters<typeof GET>[1]);
}

const memberQuery = () => db.queries.find((q) => q.table === "members")!;
const callsNamed = (name: string) => memberQuery().calls.filter((c) => c[0] === name);

beforeEach(() => {
  orgs.access = "owner";
  db.queries = [];
  db.error = null;
  db.rows = [
    {
      member_no: "SAA-00001",
      full_name: "=HYPERLINK(\"http://bad.example\",\"click\")",
      email: "@ana@example.com",
      level_id: LEVEL,
      status: "active",
      batch: "-2010",
      joined_on: "2026-01-15",
      expires_on: "2026-12-31",
    },
    {
      member_no: "SAA-00002",
      full_name: "+63 Ben Sample",
      email: "ben@example.com",
      level_id: LEVEL,
      status: "grace",
      batch: null,
      joined_on: null,
      expires_on: null,
    },
  ];
  vi.clearAllMocks();
});

describe("who may export", () => {
  it.each(["owner", "admin", "treasurer"])("lets an org %s download the CSV", async (access) => {
    orgs.access = access;
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="members-sample-alumni-\d{4}-\d{2}-\d{2}\.csv"$/);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it.each(["member", "platform_admin"])("gives a %s 403 without reading any member", async (access) => {
    orgs.access = access;
    const res = await call();
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("Forbidden");
    expect(db.queries).toEqual([]);
  });

  it("gives 404 for an org the caller cannot see, without reading any member", async () => {
    const res = await call("", "sample-cycling");
    expect(res.status).toBe(404);
    expect(db.queries).toEqual([]);
  });
});

describe("export columns and formula escaping", () => {
  it("writes the header and escapes cells starting with =, +, - or @", async () => {
    const bytes = new Uint8Array(await (await call()).arrayBuffer());
    // UTF-8 byte order mark first, so Excel reads ñ and accents correctly.
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    expect(text.startsWith(CSV_BOM)).toBe(true);
    expect(parseCsv(text)).toEqual({
      ok: true,
      rows: [
        ["Member no.", "Name", "Email", "Level", "Status", "Batch", "Joined", "Expires"],
        ["SAA-00001", "'=HYPERLINK(\"http://bad.example\",\"click\")", "'@ana@example.com", "'=Regular", "Active", "'-2010", "2026-01-15", "2026-12-31"],
        ["SAA-00002", "'+63 Ben Sample", "ben@example.com", "'=Regular", "Grace period", "", "", ""],
      ],
    });
    // No raw cell in the file starts like a formula.
    for (const line of text.slice(1).trim().split("\r\n")) {
      for (const cell of line.split(",")) expect(cell.replace(/^"/, "")).not.toMatch(/^[=+\-@]/);
    }
  });

  it("reads only the export columns", async () => {
    await call();
    expect(callsNamed("select")).toEqual([["select", "member_no, full_name, email, level_id, status, batch, joined_on, expires_on"]]);
  });
});

describe("crafted search params", () => {
  it("always scopes to the org from the slug first, even with an org_id param", async () => {
    await call(`?org_id=${ORG_B}&org=${ORG_B}`);
    expect(memberQuery().calls[1]).toEqual(["eq", "org_id", ORG_A]);
    expect(callsNamed("eq")).toEqual([["eq", "org_id", ORG_A]]);
  });

  it.each([
    "?sort=email",
    "?sort=password",
    "?sort=full_name.desc,org_id",
    "?sort=member_no;select",
    "?dir=sideways",
  ])("falls back to a whitelisted sort for %s", async (query) => {
    await call(query);
    const columns = callsNamed("order").map((c) => c[1]);
    expect(columns[0]).toBe("full_name");
    for (const column of columns) expect(["full_name", "member_no", "expires_on", "id"]).toContain(column);
  });

  it("ignores a status or level that is not a real value", async () => {
    await call("?status=active,org_id.neq.x&level=1%20or%201=1");
    expect(callsNamed("eq")).toEqual([["eq", "org_id", ORG_A]]);
  });

  it("filters by another org's level id only inside this org (finds nothing there)", async () => {
    const otherLevel = "c0000000-0000-4000-8000-000000000021";
    await call(`?status=grace&level=${otherLevel}`);
    expect(callsNamed("eq")).toEqual([
      ["eq", "org_id", ORG_A],
      ["eq", "status", "grace"],
      ["eq", "level_id", otherLevel],
    ]);
  });

  it("keeps search text inside one quoted filter, so it cannot add filters or wildcards", async () => {
    await call(`?q=${encodeURIComponent('x",org_id.neq.0,email.ilike.*%_(')}`);
    const [[, filter]] = callsNamed("or") as [string, string][];
    // Quotes, commas, *, % and _ are dropped: only the text "x org id.neq.0 email.ilike." is searched.
    expect(filter).toBe('full_name.ilike."%x org id.neq.0 email.ilike.%",email.ilike."%x org id.neq.0 email.ilike.%",member_no.ilike."%x org id.neq.0 email.ilike.%"');
    expect(filter.split(",")).toHaveLength(3);
  });

  it("exports all pages regardless of a page param", async () => {
    await call("?page=99999");
    expect(callsNamed("range")).toEqual([["range", 0, 999]]);
  });
});

describe("failures", () => {
  it("sends the user back to the table with a plain message, never the database error", async () => {
    db.error = { code: "42501", message: "permission denied for table members" };
    const res = await call("?q=Ana&status=active");
    expect(res.status).toBe(303);
    const location = res.headers.get("Location") ?? "";
    expect(location).toBe("http://localhost:3000/o/sample-alumni/members?q=Ana&status=active&export=failed");
    expect(location).not.toMatch(/permission|42501/);
  });
});
