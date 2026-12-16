import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";
import type { IssueInvoiceState } from "./actions";

/*
 * Server-side checks for the "Issue invoice" action (MEM-06-1). It is a public POST endpoint whose
 * bound slug comes back from the browser, so these call it the way a crafted request would: wrong
 * roles, unknown slugs, bad amounts. Supabase, the session and Next's helpers are fakes.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const MEMBER = "c0000000-0000-4000-8000-000000000001";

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
  error: null as { code: string; message: string; hint?: string; details?: string } | null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    async rpc(fn: string, args: Record<string, unknown>) {
      db.rpcs.push({ fn, args });
      return db.error ? { data: null, error: db.error } : { data: { id: "x", invoice_no: "INV-00042" }, error: null };
    },
  })),
}));

const { issueInvoice } = await import("./actions");

function form(values: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) fd.set(k, v);
  return fd;
}

const valid = {
  member_id: MEMBER,
  amount: "₱1,250.50",
  due_on: "2027-01-15",
  period_start: "2027-01-01",
  period_end: "2027-12-31",
};

const issue = (slug: unknown, values: Record<string, string> = valid): Promise<IssueInvoiceState> =>
  issueInvoice(slug, {}, form(values));

beforeEach(() => {
  vi.clearAllMocks();
  orgs.access = "treasurer";
  db.rpcs = [];
  db.error = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("issueInvoice", () => {
  it.each(["owner", "admin", "treasurer"] as const)("a %s issues an invoice; ₱1,250.50 is sent as 125050 centavos", async (role) => {
    orgs.access = role;
    const state = await issue("sample-alumni");
    expect(state).toEqual({ ok: true, message: "Invoice INV-00042 for ₱1,250.50 was issued." });
    expect(db.rpcs).toEqual([
      {
        fn: "issue_invoice",
        args: {
          org: ORG_A,
          member: MEMBER,
          amount_centavos: 125050,
          due_on: "2027-01-15",
          period_start: "2027-01-01",
          period_end: "2027-12-31",
        },
      },
    ]);
  });

  it.each(["member", "platform_admin"] as const)("a %s gets 403 and nothing is written", async (role) => {
    orgs.access = role;
    await expect(issue("sample-alumni")).rejects.toMatchObject({ status: 403 });
    expect(db.rpcs).toEqual([]);
  });

  it.each([42, null, "unknown-org"])("an unknown or malformed slug (%j) gets 403", async (slug) => {
    await expect(issue(slug)).rejects.toMatchObject({ status: 403 });
    expect(db.rpcs).toEqual([]);
  });

  it("rejects a bad amount before calling the database", async () => {
    const state = await issue("sample-alumni", { ...valid, amount: "12.345" });
    expect(state.ok).toBe(false);
    expect(state.errors?.amount).toBe("Enter an amount in pesos, such as 1,250.50.");
    expect(state.values?.amount).toBe("12.345");
    expect(db.rpcs).toEqual([]);
  });

  it("refuses a second invoice for the same member and period with a clear message", async () => {
    db.error = { code: "23505", message: "dup", hint: "duplicate_period", details: "INV-00007" };
    const state = await issue("sample-alumni");
    expect(state).toMatchObject({
      ok: false,
      message: "This member already has invoice INV-00007 for this period. Void or waive it before issuing a new one.",
    });
  });

  it("shows member problems on the member field", async () => {
    db.error = { code: "22023", message: "x", hint: "member_not_billable" };
    const state = await issue("sample-alumni");
    expect(state.errors?.member_id).toMatch(/cannot be invoiced/);
  });
});
