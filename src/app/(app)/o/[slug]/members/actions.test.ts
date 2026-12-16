import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Level } from "@/lib/levels";
import type { MemberDetail } from "@/lib/members";
import type { OrgAccess, OrgSummary } from "@/lib/orgs";

/*
 * Security tests for the member records actions (MEM-05-2). Server actions are public POST
 * endpoints whose bound arguments come back from the browser, so they are called here the way a
 * crafted request would: wrong roles, other orgs' member ids, bad values. Supabase, the session and
 * Next's navigation helpers are fakes that record every write.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const MEMBER = "e0000000-0000-4000-8000-000000000001";
const OTHER_ORG_MEMBER = "e0000000-0000-4000-8000-000000000002";
const LEVEL = "c0000000-0000-4000-8000-000000000011";
const LEVEL_ARCHIVED = "c0000000-0000-4000-8000-000000000012";

const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT;${url}`), { url });
  }),
  forbidden: vi.fn((): never => {
    throw Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;403"), { status: 403 });
  }),
}));
vi.mock("next/navigation", () => nav);
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => ({ id: "b0000000-0000-4000-8000-000000000001", email: "owner@example.com" })),
}));

const orgs = vi.hoisted(() => ({ access: "owner" as string }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string) =>
    slug === "sample-alumni"
      ? ({ id: "a0000000-0000-4000-8000-000000000001", slug, name: "Sample Alumni", access: orgs.access } as unknown as OrgSummary)
      : null,
  ),
}));

const data = vi.hoisted(() => ({
  member: null as MemberDetail | null,
  emails: new Set<string>(),
  levels: [] as Level[],
}));
vi.mock("@/lib/levels", () => ({ getOrgLevels: vi.fn(async () => data.levels) }));
vi.mock("@/lib/members", () => ({
  getMember: vi.fn(async (orgId: string, id: string) => (data.member && data.member.org_id === orgId && data.member.id === id ? data.member : null)),
  getOrgMemberEmailKeys: vi.fn(async () => data.emails),
}));

type DbError = { code: string; message: string; hint?: string };
const db = vi.hoisted(() => ({
  updates: [] as { values: Record<string, unknown>; filters: [string, unknown][] }[],
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  updateError: null as DbError | null,
  rpcError: null as DbError | null,
  rpcData: null as unknown,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from() {
      const write = { values: {} as Record<string, unknown>, filters: [] as [string, unknown][] };
      const builder = {
        update(values: Record<string, unknown>) {
          write.values = values;
          return builder;
        },
        eq(column: string, value: unknown) {
          write.filters.push([column, value]);
          return builder;
        },
        select() {
          return builder;
        },
        async maybeSingle() {
          if (db.updateError) return { data: null, error: db.updateError };
          db.updates.push(write);
          return { data: { id: MEMBER }, error: null };
        },
      };
      return builder;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      if (db.rpcError) return { data: null, error: db.rpcError };
      db.rpcs.push({ fn, args });
      return { data: db.rpcData, error: null };
    },
  }),
}));

const { saveMemberDetails, saveMemberStatus, importMembersCsv } = await import("./actions");

function form(values: Record<string, string | File>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.append(k, v);
  return fd;
}

function csvFile(text: string, name = "members.csv", type = "text/csv") {
  return new File([text], name, { type });
}

const detailsForm = () => form({ full_name: "Juana Sample", email: "juana@example.com", level_id: LEVEL, batch: "2010" });
const statusForm = (status: string, reason = "Board decision") =>
  form({ status, reason, joined_on: "2026-01-01", expires_on: "2026-12-31" });

beforeEach(() => {
  orgs.access = "owner";
  data.member = {
    id: MEMBER,
    org_id: ORG_A,
    profile_id: null,
    member_no: "SAA-00001",
    full_name: "Old Name",
    email: "old@example.com",
    level_id: LEVEL,
    status: "active",
    joined_on: "2026-01-01",
    expires_on: "2026-12-31",
    directory_opt_in: false,
    batch: null,
    consent_at: null,
    created_at: "2026-01-01T00:00:00Z",
  };
  data.emails = new Set();
  data.levels = [
    { id: LEVEL, org_id: ORG_A, name: "Regular", active: true } as unknown as Level,
    { id: LEVEL_ARCHIVED, org_id: ORG_A, name: "Founders", active: false } as unknown as Level,
  ];
  db.updates = [];
  db.rpcs = [];
  db.updateError = null;
  db.rpcError = null;
  db.rpcData = null;
  vi.clearAllMocks();
});

describe("saveMemberDetails", () => {
  it.each<OrgAccess>(["treasurer", "member", "platform_admin"])("refuses %s with 403 and writes nothing", async (access) => {
    orgs.access = access;
    await expect(saveMemberDetails("sample-alumni", MEMBER, {}, detailsForm())).rejects.toThrow(/403/);
    expect(db.updates).toEqual([]);
  });

  it("refuses an unknown org with 403", async () => {
    await expect(saveMemberDetails("other-org", MEMBER, {}, detailsForm())).rejects.toThrow(/403/);
  });

  it("saves only name, email, level and batch, scoped to the org, then redirects", async () => {
    const fd = detailsForm();
    fd.append("status", "archived");
    fd.append("org_id", "a0000000-0000-4000-8000-000000000002");
    await expect(saveMemberDetails("sample-alumni", MEMBER, {}, fd)).rejects.toThrow(/NEXT_REDIRECT/);
    expect(db.updates).toEqual([
      {
        values: { full_name: "Juana Sample", email: "juana@example.com", level_id: LEVEL, batch: "2010" },
        filters: [
          ["org_id", ORG_A],
          ["id", MEMBER],
        ],
      },
    ]);
    expect(nav.redirect).toHaveBeenCalledWith(`/o/sample-alumni/members/${MEMBER}?saved=details`);
  });

  it("returns field errors for invalid values", async () => {
    const state = await saveMemberDetails("sample-alumni", MEMBER, {}, form({ full_name: "", email: "x", level_id: LEVEL, batch: "" }));
    expect(state.errors).toMatchObject({ full_name: expect.any(String), email: expect.any(String) });
    expect(db.updates).toEqual([]);
  });

  it("refuses another org's member and a malformed id", async () => {
    expect((await saveMemberDetails("sample-alumni", OTHER_ORG_MEMBER, {}, detailsForm())).message).toMatch(/no longer exists/);
    expect((await saveMemberDetails("sample-alumni", "not-a-uuid", {}, detailsForm())).message).toMatch(/no longer exists/);
    expect(db.updates).toEqual([]);
  });

  it("refuses a level of another org and a newly chosen archived level", async () => {
    const other = form({ full_name: "A", email: "a@example.com", level_id: "c0000000-0000-4000-8000-000000000099", batch: "" });
    expect((await saveMemberDetails("sample-alumni", MEMBER, {}, other)).errors?.level_id).toBeTruthy();
    const archived = form({ full_name: "A", email: "a@example.com", level_id: LEVEL_ARCHIVED, batch: "" });
    expect((await saveMemberDetails("sample-alumni", MEMBER, {}, archived)).errors?.level_id).toMatch(/archived/);
    expect(db.updates).toEqual([]);
  });

  it("explains a taken email", async () => {
    db.updateError = { code: "23505", message: "duplicate key" };
    const state = await saveMemberDetails("sample-alumni", MEMBER, {}, detailsForm());
    expect(state.errors?.email).toMatch(/already uses this email/);
  });
});

describe("saveMemberStatus", () => {
  it.each<OrgAccess>(["member", "platform_admin"])("refuses %s with 403", async (access) => {
    orgs.access = access;
    await expect(saveMemberStatus("sample-alumni", MEMBER, {}, statusForm("suspended"))).rejects.toThrow(/403/);
    expect(db.rpcs).toEqual([]);
  });

  it("lets a treasurer change status and dates through update_member_membership", async () => {
    orgs.access = "treasurer";
    await expect(saveMemberStatus("sample-alumni", MEMBER, {}, statusForm("suspended", "Unpaid dues"))).rejects.toThrow(/NEXT_REDIRECT/);
    expect(db.rpcs).toEqual([
      {
        fn: "update_member_membership",
        args: {
          p_org: ORG_A,
          p_member: MEMBER,
          p_status: "suspended",
          p_reason: "Unpaid dues",
          p_joined_on: "2026-01-01",
          p_expires_on: "2026-12-31",
        },
      },
    ]);
  });

  it("refuses a status change the lifecycle does not allow, before calling the database", async () => {
    data.member!.status = "suspended";
    const state = await saveMemberStatus("sample-alumni", MEMBER, {}, statusForm("grace"));
    expect(state.errors?.status).toBe("A member who is suspended cannot be moved to grace period.");
    expect(db.rpcs).toEqual([]);
  });

  it("refuses a status change without a reason", async () => {
    const state = await saveMemberStatus("sample-alumni", MEMBER, {}, statusForm("suspended", ""));
    expect(state.errors?.reason).toBeTruthy();
    expect(db.rpcs).toEqual([]);
  });

  it("reports a transition the database refused (status changed meanwhile)", async () => {
    db.rpcError = { code: "23514", message: "invalid", hint: "invalid_transition" };
    const state = await saveMemberStatus("sample-alumni", MEMBER, {}, statusForm("suspended"));
    expect(state.errors?.status).toMatch(/cannot be moved/);
  });

  it("says when nothing changed", async () => {
    const state = await saveMemberStatus("sample-alumni", MEMBER, {}, statusForm("active", ""));
    expect(state.message).toMatch(/Nothing changed/);
    expect(db.rpcs).toEqual([]);
  });
});

describe("importMembersCsv", () => {
  const goodCsv = "full_name,email,level\nAna Sample,ana@example.com,Regular\nBen Sample,,Regular\nCora Sample,cora@example.com,Regular\n";

  it.each<OrgAccess>(["treasurer", "member", "platform_admin"])("refuses %s with 403", async (access) => {
    orgs.access = access;
    await expect(importMembersCsv("sample-alumni", {}, form({ file: csvFile(goodCsv) }))).rejects.toThrow(/403/);
    expect(db.rpcs).toEqual([]);
  });

  it("sends only the valid, non-duplicate rows and reports the rest", async () => {
    data.emails = new Set(["cora@example.com"]);
    db.rpcData = [{ row: 2, result: "imported", member_id: MEMBER, member_no: "SAA-00002" }];
    const state = await importMembersCsv("sample-alumni", {}, form({ file: csvFile(goodCsv) }));
    expect(db.rpcs).toHaveLength(1);
    expect(db.rpcs[0].fn).toBe("import_members");
    expect(db.rpcs[0].args.p_org).toBe(ORG_A);
    expect((db.rpcs[0].args.p_rows as { email: string }[]).map((r) => r.email)).toEqual(["ana@example.com"]);
    expect(state.report).toMatchObject({ totalRows: 3, imported: 1, errors: 1, duplicates: 1 });
    expect(state.report?.lines.map((l) => l.text)).toEqual([
      "Row 3: email is missing",
      "Row 4: duplicate: a member with this email is already in the organization",
    ]);
  });

  it("does not call the database when no row is valid", async () => {
    const state = await importMembersCsv("sample-alumni", {}, form({ file: csvFile("full_name,email,level\n,,\nX,,\n") }));
    expect(db.rpcs).toEqual([]);
    expect(state.report?.imported).toBe(0);
  });

  it("caps the file size", async () => {
    const big = csvFile(`full_name,email,level\n${"x".repeat(1_000_001)}`);
    const state = await importMembersCsv("sample-alumni", {}, form({ file: big }));
    expect(state.error).toMatch(/larger than 1 MB/);
    expect(db.rpcs).toEqual([]);
  });

  it("refuses a missing file, a non-CSV file and non-UTF-8 text", async () => {
    expect((await importMembersCsv("sample-alumni", {}, form({}))).error).toMatch(/Choose a CSV file/);
    expect((await importMembersCsv("sample-alumni", {}, form({ file: csvFile("a", "photo.png", "image/png") }))).error).toMatch(/\.csv/);
    const latin1 = new File([new Uint8Array([0x6e, 0x61, 0x6d, 0x65, 0x0a, 0xf1])], "m.csv", { type: "text/csv" });
    expect((await importMembersCsv("sample-alumni", {}, form({ file: latin1 }))).error).toMatch(/UTF-8/);
  });

  it("reports a database failure without a report", async () => {
    db.rpcError = { code: "42501", message: "not allowed" };
    const state = await importMembersCsv("sample-alumni", {}, form({ file: csvFile(goodCsv) }));
    expect(state.error).toMatch(/Nothing was saved/);
    expect(state.report).toBeUndefined();
  });
});

/*
 * MEM-05-3 (Test): the stage's security checks, run against the same fakes. A member calling any
 * write action gets 403 before anything is read; the import refuses non-CSV files, files over 2 MB
 * and files over 5,000 rows (the real caps are stricter: 1 MB and 1,000 rows) before the database.
 */
describe("MEM-05-3 security checks", () => {
  const rowsCsv = (n: number) =>
    ["full_name,email,level", ...Array.from({ length: n }, (_, i) => `Member ${i},m${i}@example.com,Regular`)].join("\n");

  it("gives a member 403 on every member records action, without reading or writing", async () => {
    orgs.access = "member";
    const { getMember, getOrgMemberEmailKeys } = await import("@/lib/members");
    await expect(saveMemberDetails("sample-alumni", MEMBER, {}, detailsForm())).rejects.toThrow(/403/);
    await expect(saveMemberStatus("sample-alumni", MEMBER, {}, statusForm("suspended"))).rejects.toThrow(/403/);
    await expect(importMembersCsv("sample-alumni", {}, form({ file: csvFile(rowsCsv(1)) }))).rejects.toThrow(/403/);
    expect(getMember).not.toHaveBeenCalled();
    expect(getOrgMemberEmailKeys).not.toHaveBeenCalled();
    expect(db.updates).toEqual([]);
    expect(db.rpcs).toEqual([]);
  });

  it("refuses a file over 2 MB before reading it", async () => {
    const big = csvFile(`full_name,email,level\n${"Ana Sample,ana@example.com,Regular\n".repeat(80_000)}`);
    expect(big.size).toBeGreaterThan(2_000_000);
    const state = await importMembersCsv("sample-alumni", {}, form({ file: big }));
    expect(state.error).toMatch(/larger than 1 MB/);
    expect(state.report).toBeUndefined();
    expect(db.rpcs).toEqual([]);
  });

  it("refuses a file over 5,000 rows (and over the 1,000-row cap) without saving any row", async () => {
    for (const n of [5_001, 1_001]) {
      const state = await importMembersCsv("sample-alumni", {}, form({ file: csvFile(rowsCsv(n)) }));
      expect(state.error).toMatch(/more than 1,000 members/);
    }
    expect(db.rpcs).toEqual([]);
  });

  it("accepts exactly 1,000 rows", async () => {
    db.rpcData = [];
    const state = await importMembersCsv("sample-alumni", {}, form({ file: csvFile(rowsCsv(1_000)) }));
    expect(state.error).toBeUndefined();
    expect((db.rpcs[0].args.p_rows as unknown[]).length).toBe(1_000);
  });

  // Fix: members.xls used to pass because browsers report it as application/vnd.ms-excel.
  it("refuses an Excel file even when its type looks like CSV", async () => {
    const xls = csvFile(rowsCsv(2), "members.xls", "application/vnd.ms-excel");
    const state = await importMembersCsv("sample-alumni", {}, form({ file: xls }));
    expect(state.error).toMatch(/Choose a \.csv file/);
    expect(db.rpcs).toEqual([]);
  });

  it("still accepts a .csv that Windows reports as application/vnd.ms-excel", async () => {
    db.rpcData = [];
    const state = await importMembersCsv("sample-alumni", {}, form({ file: csvFile(rowsCsv(2), "members.csv", "application/vnd.ms-excel") }));
    expect(state.error).toBeUndefined();
    expect(db.rpcs).toHaveLength(1);
  });

  // Fix: a binary file saved as .csv reached the database, which refuses NUL characters, so the
  // whole import failed with a generic error.
  it("refuses a binary file named .csv before the database", async () => {
    const binary = csvFile(`full_name,email,level\nAna\u0000Sample,ana@example.com,Regular\n`);
    const state = await importMembersCsv("sample-alumni", {}, form({ file: binary }));
    expect(state.error).toMatch(/not a CSV text file/);
    expect(db.rpcs).toEqual([]);
  });

  it("never echoes database error details to the user", async () => {
    db.rpcError = { code: "42501", message: "permission denied for table members (secret detail)" };
    const state = await importMembersCsv("sample-alumni", {}, form({ file: csvFile(rowsCsv(1)) }));
    expect(JSON.stringify(state)).not.toMatch(/permission denied|secret detail/);
    db.rpcError = { code: "XX000", message: "internal: org a0000000 row data" };
    const status = await saveMemberStatus("sample-alumni", MEMBER, {}, statusForm("suspended"));
    expect(JSON.stringify(status)).not.toMatch(/internal|row data/);
  });
});
