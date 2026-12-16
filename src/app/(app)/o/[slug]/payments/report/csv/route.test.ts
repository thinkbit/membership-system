import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";
import type { PaymentsReport } from "@/lib/payments-report";
import { paymentsReportRows, paymentsReportTotals } from "@/lib/domain/payments-report";

/*
 * Payments report CSV (MEM-06-5): officers and platform admins of the slug's org only, for the
 * period in the query string; the loader is faked and records the org and period it was asked for.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";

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
    return { id: "b0000000-0000-4000-8000-000000000002" };
  }),
}));

const orgs = vi.hoisted(() => ({ access: "treasurer" as OrgAccess }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string): Promise<OrgSummary | null> =>
    slug === "sample-alumni"
      ? {
          id: "a0000000-0000-4000-8000-000000000001",
          slug,
          name: "Sample Alumni Association",
          logoPath: null,
          primaryColor: null,
          settings: { membership_year: "calendar", grace_days: 30, directory_enabled: false, plan: "free" },
          access: orgs.access,
        }
      : null,
  ),
}));

const loader = vi.hoisted(() => ({ calls: [] as unknown[][] }));
vi.mock("@/lib/payments-report", async () => {
  const domain = await import("@/lib/domain/payments-report");
  return {
    getPaymentsReport: vi.fn(async (orgId: string, period: { from: string; to: string }): Promise<PaymentsReport> => {
      loader.calls.push([orgId, period]);
      const rows = domain.paymentsReportRows([
        {
          invoiceId: "i1",
          invoiceNo: "INV-00001",
          memberName: "Ana Sample",
          memberNo: "SAA-00001",
          status: "open",
          amountCentavos: 100000,
          paidCentavos: 30000,
          periodStart: "2026-01-01",
          periodEnd: "2026-12-31",
          dueOn: "2026-01-15",
        },
      ]);
      return { period, rows, totals: domain.paymentsReportTotals(rows) };
    }),
  };
});

const { GET } = await import("./route");

function get(slug = "sample-alumni", query = "from=2026-01-01&to=2026-12-31") {
  const request = { nextUrl: new URL(`https://app.example.com/o/${slug}/payments/report/csv?${query}`) };
  return GET(request as never, { params: Promise.resolve({ slug }) } as never);
}

beforeEach(() => {
  session.signedIn = true;
  orgs.access = "treasurer";
  loader.calls = [];
});

describe("GET /o/[slug]/payments/report/csv", () => {
  it.each(["owner", "admin", "treasurer", "platform_admin"] as OrgAccess[])("downloads the CSV for %s", async (access) => {
    orgs.access = access;
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="payments-report-sample-alumni-2026-01-01-to-2026-12-31.csv"',
    );
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(loader.calls).toEqual([[ORG_A, { from: "2026-01-01", to: "2026-12-31" }]]);
    const body = await res.text();
    expect(body).toContain("INV-00001,Ana Sample,SAA-00001,2026-01-01,2026-12-31,2026-01-15,Unpaid,1000.00,300.00,700.00,0.00");
    expect(body.trimEnd().split("\r\n").at(-1)).toBe("Total,1 invoices,,,,,,1000.00,300.00,700.00,0.00");
  });

  it("matches the totals the screen shows", async () => {
    const totals = paymentsReportTotals(
      paymentsReportRows([
        {
          invoiceId: "i1",
          invoiceNo: "INV-00001",
          memberName: "Ana Sample",
          memberNo: "SAA-00001",
          status: "open",
          amountCentavos: 100000,
          paidCentavos: 30000,
          periodStart: "2026-01-01",
          periodEnd: "2026-12-31",
          dueOn: "2026-01-15",
        },
      ]),
    );
    const last = (await (await get()).text()).trimEnd().split("\r\n").at(-1)!.split(",");
    expect(Math.round(Number(last[8]) * 100)).toBe(totals.collectedCentavos);
    expect(Math.round(Number(last[9]) * 100)).toBe(totals.outstandingCentavos);
    expect(Math.round(Number(last[10]) * 100)).toBe(totals.waivedCentavos);
  });

  it("refuses members (403) and unknown orgs (404) without loading anything", async () => {
    orgs.access = "member";
    await expect(get()).rejects.toMatchObject({ status: 403 });
    await expect(get("other-org")).rejects.toMatchObject({ status: 404 });
    expect(loader.calls).toEqual([]);
  });

  it("sends signed-out callers to /login", async () => {
    session.signedIn = false;
    await expect(get()).rejects.toMatchObject({ url: "/login" });
    expect(loader.calls).toEqual([]);
  });

  it("answers 400 for an invalid period", async () => {
    const res = await get("sample-alumni", "from=2026-12-31&to=2026-01-01");
    expect(res.status).toBe(400);
    expect(await res.text()).toBe("The end date cannot be before the start date.");
    expect(loader.calls).toEqual([]);
  });
});
