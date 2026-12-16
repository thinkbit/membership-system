import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";
import type { ReviewPaymentState } from "./actions";

/*
 * Server-side checks for the payments queue action (MEM-06-2). It is a public POST endpoint whose
 * bound slug and payment id come back from the browser, so these call it the way a crafted request
 * would: wrong roles, another org's payment, a reviewed payment, a rejection without a reason.
 * Supabase, the session and Next's helpers are fakes that record every RPC.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const PAYMENT = "f0000000-0000-4000-8000-000000000001";
const OTHER_ORG_PAYMENT = "f0000000-0000-4000-8000-000000000099";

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
  requireUser: vi.fn(async () => ({ id: "b0000000-0000-4000-8000-000000000002", email: "t@example.com", name: "T", avatarUrl: null, role: "member" })),
}));

const orgs = vi.hoisted(() => ({ access: "treasurer" as OrgAccess | null }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string): Promise<OrgSummary | null> =>
    slug === "sample-alumni" && orgs.access
      ? {
          id: ORG_A,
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

const db = vi.hoisted(() => ({
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  filters: [] as [string, unknown][],
  paymentStatus: "pending",
  error: null as { code: string; message: string; hint?: string; details?: string } | null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => {
    const filters: [string, unknown][] = [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        db.filters.push([column, value]);
        return query;
      },
      maybeSingle: async () => {
        const id = filters.find(([c]) => c === "id")?.[1];
        const org = filters.find(([c]) => c === "org_id")?.[1];
        return { data: org === ORG_A && id === PAYMENT ? { id: PAYMENT, status: db.paymentStatus } : null, error: null };
      },
    };
    return {
      from: () => query,
      async rpc(fn: string, args: Record<string, unknown>) {
        db.rpcs.push({ fn, args });
        if (db.error) return { data: null, error: db.error };
        return fn === "confirm_payment"
          ? { data: { invoice_no: "INV-00012", receipt_id: PAYMENT, receipt_no: "OR-00021", member_status: "active", expires_on: "2027-12-31" }, error: null }
          : { data: { invoice_no: "INV-00012", invoice_status: "open" }, error: null };
      },
    };
  }),
}));

const { reviewPayment } = await import("./actions");

function form(values: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
}

const review = (values: Record<string, string>, slug: unknown = "sample-alumni", id: unknown = PAYMENT): Promise<ReviewPaymentState> =>
  reviewPayment(slug, id, {}, form(values));

beforeEach(() => {
  vi.clearAllMocks();
  orgs.access = "treasurer";
  db.rpcs = [];
  db.filters = [];
  db.paymentStatus = "pending";
  db.error = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("reviewPayment", () => {
  it.each(["owner", "admin", "treasurer"] as const)("a %s confirms a pending payment and lands back on the queue", async (role) => {
    orgs.access = role;
    await expect(review({ decision: "confirm" })).rejects.toMatchObject({ url: `/o/sample-alumni/payments?reviewed=${PAYMENT}` });
    expect(db.rpcs).toEqual([{ fn: "confirm_payment", args: { payment: PAYMENT } }]);
  });

  it("looks the payment up inside the org from the slug", async () => {
    await expect(review({ decision: "confirm" })).rejects.toMatchObject({ url: expect.any(String) });
    expect(db.filters).toContainEqual(["org_id", ORG_A]);
  });

  it("rejects with the trimmed reason", async () => {
    await expect(review({ decision: "reject", reason: "  The amount does not match.  " })).rejects.toMatchObject({
      url: `/o/sample-alumni/payments?reviewed=${PAYMENT}`,
    });
    expect(db.rpcs).toEqual([{ fn: "reject_payment", args: { payment: PAYMENT, reason: "The amount does not match." } }]);
  });

  it("a rejection without a reason is refused before the database", async () => {
    const state = await review({ decision: "reject", reason: "  " });
    expect(state.errors?.reason).toBe("Enter a reason.");
    expect(db.rpcs).toEqual([]);
  });

  it("an unknown decision is refused", async () => {
    const state = await review({ decision: "approve" });
    expect(state.errors?.decision).toBe("Choose confirm or reject.");
    expect(db.rpcs).toEqual([]);
  });

  it.each(["member", "platform_admin"] as const)("a %s gets 403 and nothing is written", async (role) => {
    orgs.access = role;
    await expect(review({ decision: "confirm" })).rejects.toMatchObject({ status: 403 });
    expect(db.rpcs).toEqual([]);
  });

  it.each([42, null, "unknown-org"])("an unknown or malformed slug (%j) gets 403", async (slug) => {
    await expect(review({ decision: "confirm" }, slug)).rejects.toMatchObject({ status: 403 });
    expect(db.rpcs).toEqual([]);
  });

  it.each([null, "not-a-uuid", 7])("a malformed payment id (%j) is refused", async (id) => {
    const state = await review({ decision: "confirm" }, "sample-alumni", id);
    expect(state.message).toMatch(/not valid/);
    expect(db.rpcs).toEqual([]);
  });

  it("another org's payment is not found and nothing is written", async () => {
    const state = await review({ decision: "confirm" }, "sample-alumni", OTHER_ORG_PAYMENT);
    expect(state.message).toBe("This payment was not found in your organization.");
    expect(db.rpcs).toEqual([]);
  });

  it("an already reviewed payment is not sent again", async () => {
    db.paymentStatus = "confirmed";
    const state = await review({ decision: "confirm" });
    expect(state.message).toMatch(/already confirmed/);
    expect(db.rpcs).toEqual([]);
  });

  it("shows a race (reviewed by someone else meanwhile) as a message", async () => {
    db.error = { code: "55000", message: "x", hint: "payment_not_pending", details: "rejected" };
    const state = await review({ decision: "confirm" });
    expect(state.message).toMatch(/already rejected/);
  });

  it("keeps the typed reason when the database refuses it", async () => {
    db.error = { code: "22023", message: "x", hint: "invalid_reason" };
    const state = await review({ decision: "reject", reason: "abc" });
    expect(state).toEqual({ errors: { reason: "Give a reason of 3 to 500 characters." }, reason: "abc" });
  });
});
