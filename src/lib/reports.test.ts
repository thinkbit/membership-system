import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * MEM-10-3 security checks of the dashboard loaders (src/lib/reports.ts, src/lib/dashboard.ts):
 *   - each report function is called with the org id the server passed in (never one from the
 *     request) and with `as_of` only when a report date was chosen;
 *   - a database error or an unexpected result shape shows one plain sentence: no SQL, SQLSTATE,
 *     table names or another org's name reach the screen (the server log gets the code).
 */

const ORG_A = "a0000000-0000-4000-8000-00000000000a";

type RpcResult = { data: unknown; error: { code?: string; message?: string } | null };
const db = vi.hoisted(() => ({
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  next: new Map<string, RpcResult>(),
  countError: null as { code?: string; message?: string } | null,
}));

/** A query builder whose every filter returns itself and which resolves to a count. */
function countQuery() {
  const result = { count: db.countError ? null : 3, error: db.countError, data: null };
  const builder: Record<string, unknown> = {};
  for (const name of ["select", "eq", "gte", "lte"]) builder[name] = () => builder;
  builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve);
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      db.rpcs.push({ fn, args });
      return db.next.get(fn) ?? { data: null, error: { code: "XX000", message: "no fixture" } };
    }),
    from: vi.fn(() => countQuery()),
  })),
}));

const { getDuesAgeing, getMemberFlow, getRetention } = await import("./reports");
const { getDashboardKpis } = await import("./dashboard");

/** What a Postgres error can carry: SQL, a table, and another org's name. None of it may be shown. */
const LEAKY_ERROR = {
  code: "42501",
  message:
    'permission denied for table invoices: select * from membership.invoices where org_id = \'b0000000\' (org "Batch 2010 Alumni Club")',
};
const PLAIN = "This report could not be loaded. Refresh the page to try again.";

function expectNoLeak(text: string) {
  for (const fragment of ["select", "membership.", "invoices", "42501", "Batch 2010", "permission denied", "org_id"]) {
    expect(text).not.toContain(fragment);
  }
}

beforeEach(() => {
  db.rpcs = [];
  db.next.clear();
  db.countError = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("report loaders call the database for the server's org only", () => {
  it("leave as_of out by default (the database uses today in Manila)", async () => {
    await getMemberFlow(ORG_A);
    await getRetention(ORG_A);
    await getDuesAgeing(ORG_A);
    expect(db.rpcs).toEqual([
      { fn: "dashboard_member_flow", args: { org: ORG_A } },
      { fn: "dashboard_retention", args: { org: ORG_A } },
      { fn: "dashboard_dues_ageing", args: { org: ORG_A } },
    ]);
  });

  it("pass the checked report date as as_of", async () => {
    await getMemberFlow(ORG_A, { asOf: "2026-11-30" });
    await getRetention(ORG_A, "2026-11-30");
    await getDuesAgeing(ORG_A, "2026-11-30");
    expect(db.rpcs.map((r) => r.args)).toEqual([
      { org: ORG_A, as_of: "2026-11-30" },
      { org: ORG_A, as_of: "2026-11-30" },
      { org: ORG_A, as_of: "2026-11-30" },
    ]);
  });

  it("line the chart up with the 12 months ending in the report date's month", async () => {
    db.next.set("dashboard_member_flow", {
      data: [{ month: "2026-11-01", new_members: 2, lapsed_members: 1 }],
      error: null,
    });
    const result = await getMemberFlow(ORG_A, { asOf: "2026-11-30" });
    expect(result.error).toBeNull();
    expect(result.data).toHaveLength(12);
    expect(result.data![0].month).toBe("2025-12-01");
    expect(result.data![11]).toEqual({ month: "2026-11-01", newMembers: 2, lapsedMembers: 1 });
  });
});

describe("report errors show a plain sentence only", () => {
  it.each(["dashboard_member_flow", "dashboard_retention", "dashboard_dues_ageing"])(
    "%s: database error",
    async (fn) => {
      db.next.set(fn, { data: null, error: LEAKY_ERROR });
      const load = { dashboard_member_flow: getMemberFlow, dashboard_retention: getRetention, dashboard_dues_ageing: getDuesAgeing }[
        fn
      ]!;
      const result = await load(ORG_A);
      expect(result).toEqual({ data: null, error: PLAIN });
      expectNoLeak(result.error!);
      // The operator log keeps the SQLSTATE.
      expect(console.error).toHaveBeenCalledWith(`${fn} failed`, expect.objectContaining({ code: "42501" }));
    },
  );

  it.each([
    ["dashboard_member_flow", [{ month: "not a date", new_members: 1, lapsed_members: 0 }]],
    ["dashboard_retention", [{ window_start: "2030-06-15", window_end: "2031-06-14", due_members: 1, renewed_members: 2 }]],
    ["dashboard_dues_ageing", [{ bucket: "0-30", invoice_count: 1, total_centavos: 100 }]],
  ])("%s: unexpected result shape", async (fn, data) => {
    db.next.set(fn, { data, error: null });
    const load = { dashboard_member_flow: getMemberFlow, dashboard_retention: getRetention, dashboard_dues_ageing: getDuesAgeing }[fn]!;
    expect(await load(ORG_A)).toEqual({ data: null, error: PLAIN });
  });

  it("KPIs: a failed query or dues sum shows one plain sentence", async () => {
    db.countError = LEAKY_ERROR;
    db.next.set("dues_collected_centavos", { data: null, error: LEAKY_ERROR });
    const kpis = await getDashboardKpis(ORG_A, new Date("2026-12-16T04:00:00Z"));
    expect(kpis.error).toBe("Some numbers could not be loaded. Refresh to try again.");
    expectNoLeak(kpis.error!);
    expect(kpis.duesThisMonth).toBeNull();
    expect(kpis.duesThisYear).toBeNull();
  });

  it("KPIs: the dues sums are asked for this org's Manila month and year", async () => {
    db.next.set("dues_collected_centavos", { data: 50000, error: null });
    const kpis = await getDashboardKpis(ORG_A, new Date("2026-12-16T04:00:00Z"));
    expect(kpis.error).toBeNull();
    expect(kpis.duesThisMonth).toBe(50000);
    expect(db.rpcs).toEqual([
      {
        fn: "dues_collected_centavos",
        args: { org: ORG_A, period_start: "2026-11-30T16:00:00.000Z", period_end: "2026-12-31T16:00:00.000Z" },
      },
      {
        fn: "dues_collected_centavos",
        args: { org: ORG_A, period_start: "2025-12-31T16:00:00.000Z", period_end: "2026-12-31T16:00:00.000Z" },
      },
    ]);
  });
});
