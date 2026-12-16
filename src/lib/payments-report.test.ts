import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * MEM-06-5: the report loader calls payments_report() for the org and period and reads every page,
 * so a period with more invoices than the API's row limit is never cut off (totals stay right).
 */

const ORG = "a0000000-0000-4000-8000-000000000001";

const db = vi.hoisted(() => ({
  total: 0,
  calls: [] as { fn: string; args: unknown; from: number; to: number }[],
  error: null as { code: string } | null,
}));

function row(n: number) {
  return {
    invoice_id: `i${n}`,
    invoice_no: `INV-${String(n).padStart(5, "0")}`,
    member_id: "m1",
    member_name: "Ana Sample",
    member_no: null,
    status: n % 2 === 0 ? "paid" : "open",
    amount_centavos: 50000,
    paid_centavos: n % 2 === 0 ? 50000 : 10000,
    period_start: "2026-01-01",
    period_end: null,
    due_on: "2026-01-15",
  };
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    rpc(fn: string, args: unknown) {
      return {
        async range(from: number, to: number) {
          db.calls.push({ fn, args, from, to });
          if (db.error) return { data: null, error: db.error };
          const data = [];
          for (let n = from; n <= Math.min(to, db.total - 1); n++) data.push(row(n));
          return { data, error: null };
        },
      };
    },
  })),
}));

const { getPaymentsReport, REPORT_PAGE_SIZE } = await import("./payments-report");

beforeEach(() => {
  db.calls = [];
  db.error = null;
});

describe("getPaymentsReport", () => {
  it("asks for the org and period and reads every page", async () => {
    db.total = REPORT_PAGE_SIZE + 5;
    const report = await getPaymentsReport(ORG, { from: "2026-01-01", to: "2026-12-31" });
    expect(db.calls.map((c) => [c.fn, c.args, c.from, c.to])).toEqual([
      ["payments_report", { org: ORG, from_date: "2026-01-01", to_date: "2026-12-31" }, 0, REPORT_PAGE_SIZE - 1],
      ["payments_report", { org: ORG, from_date: "2026-01-01", to_date: "2026-12-31" }, REPORT_PAGE_SIZE, 2 * REPORT_PAGE_SIZE - 1],
    ]);
    expect(report.rows).toHaveLength(REPORT_PAGE_SIZE + 5);
    const paid = Math.ceil((REPORT_PAGE_SIZE + 5) / 2);
    const open = REPORT_PAGE_SIZE + 5 - paid;
    expect(report.totals.collectedCentavos).toBe(paid * 50000 + open * 10000);
    expect(report.totals.outstandingCentavos).toBe(open * 40000);
  });

  it("returns empty totals for a period without invoices", async () => {
    db.total = 0;
    const report = await getPaymentsReport(ORG, { from: "2030-01-01", to: "2030-12-31" });
    expect(report.rows).toEqual([]);
    expect(report.totals.invoiceCount).toBe(0);
    expect(db.calls).toHaveLength(1);
  });

  it("throws a load error without the database's message", async () => {
    db.error = { code: "42501" };
    await expect(getPaymentsReport(ORG, { from: "2026-01-01", to: "2026-12-31" })).rejects.toThrow(
      "Could not load the payments report (42501).",
    );
  });
});
