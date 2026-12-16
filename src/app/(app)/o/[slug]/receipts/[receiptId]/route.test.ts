import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";
import type { ReceiptData } from "@/lib/pdf/receipt";

/*
 * Receipt PDF routes (MEM-06-2). Officers download from /o/[slug]/receipts/[id], scoped to the org
 * from the slug; members from /invoices/receipts/[id], scoped to their own member rows. The data
 * loader is faked: these check who may call it, with which scope, and the response headers.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const RECEIPT = "f1000000-0000-4000-8000-000000000001";
const USER = "b0000000-0000-4000-8000-000000000005";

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
    return { id: "b0000000-0000-4000-8000-000000000005" };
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

const sample: ReceiptData = {
  receiptNo: "OR-00021",
  orgName: "Sample Alumni Association",
  memberName: "Ana Sample",
  memberNo: "SAA-00001",
  invoiceNo: "INV-00012",
  periodStart: "2027-01-01",
  periodEnd: "2027-12-31",
  amountCentavos: 125050,
  method: "gcash",
  referenceNo: "1234567890123",
  confirmedAt: "2026-12-11T07:04:00Z",
};

const loader = vi.hoisted(() => ({ calls: [] as unknown[][], found: true }));
vi.mock("@/lib/payments", () => ({
  getReceiptData: vi.fn(async (...args: unknown[]) => {
    loader.calls.push(args);
    return loader.found ? sample : null;
  }),
}));

const officerRoute = await import("./route");
const memberRoute = await import("@/app/(app)/invoices/receipts/[receiptId]/route");

const officerGet = (slug = "sample-alumni", receiptId = RECEIPT) =>
  officerRoute.GET({} as never, { params: Promise.resolve({ slug, receiptId }) } as never);
const memberGet = (receiptId = RECEIPT) => memberRoute.GET({} as never, { params: Promise.resolve({ receiptId }) } as never);

beforeEach(() => {
  vi.clearAllMocks();
  session.signedIn = true;
  orgs.access = "treasurer";
  loader.calls = [];
  loader.found = true;
});

describe("officer receipt route", () => {
  it.each(["owner", "admin", "treasurer", "platform_admin"] as const)("a %s downloads the PDF of a receipt in the org", async (role) => {
    orgs.access = role;
    const response = await officerGet();
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/pdf");
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="receipt-OR-00021.pdf"');
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const body = new Uint8Array(await response.arrayBuffer());
    expect(String.fromCharCode(...body.slice(0, 8))).toBe("%PDF-1.4");
    expect(loader.calls).toEqual([[RECEIPT, { orgId: ORG_A }]]);
  });

  it("a member of the org gets 403 here", async () => {
    orgs.access = "member";
    await expect(officerGet()).rejects.toMatchObject({ status: 403 });
    expect(loader.calls).toEqual([]);
  });

  it("an unknown org gets 403", async () => {
    await expect(officerGet("other-org")).rejects.toMatchObject({ status: 403 });
  });

  it("a receipt outside the org is 404", async () => {
    loader.found = false;
    await expect(officerGet()).rejects.toMatchObject({ status: 404 });
  });

  it("signed-out callers go to /login", async () => {
    session.signedIn = false;
    await expect(officerGet()).rejects.toMatchObject({ url: "/login" });
    expect(loader.calls).toEqual([]);
  });
});

describe("member receipt route", () => {
  it("looks the receipt up among the caller's own member rows", async () => {
    const response = await memberGet();
    expect(response.status).toBe(200);
    expect(loader.calls).toEqual([[RECEIPT, { profileId: USER }]]);
  });

  it("someone else's receipt is 404", async () => {
    loader.found = false;
    await expect(memberGet()).rejects.toMatchObject({ status: 404 });
  });

  it("signed-out callers go to /login", async () => {
    session.signedIn = false;
    await expect(memberGet()).rejects.toMatchObject({ url: "/login" });
  });
});
