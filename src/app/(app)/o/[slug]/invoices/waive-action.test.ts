import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";
import type { WaiveInvoiceState } from "./actions";

/*
 * Server-side checks for the "Waive" action (MEM-06-2): a reason is required, only owners, admins
 * and treasurers may waive, and the invoice must be an open invoice of the org from the slug.
 * Supabase, the session and Next's helpers are fakes that record every RPC.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const INVOICE = "f0000000-0000-4000-8000-000000000001";
const OTHER_INVOICE = "f0000000-0000-4000-8000-000000000099";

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
  invoiceStatus: "open",
  error: null as { code: string; message: string; hint?: string } | null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => {
    const filters: [string, unknown][] = [];
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => {
        filters.push([column, value]);
        return query;
      },
      maybeSingle: async () => {
        const id = filters.find(([c]) => c === "id")?.[1];
        const org = filters.find(([c]) => c === "org_id")?.[1];
        return { data: org === ORG_A && id === INVOICE ? { id: INVOICE, status: db.invoiceStatus } : null, error: null };
      },
    };
    return {
      from: () => query,
      async rpc(fn: string, args: Record<string, unknown>) {
        db.rpcs.push({ fn, args });
        return db.error ? { data: null, error: db.error } : { data: { status: "waived" }, error: null };
      },
    };
  }),
}));

const { waiveInvoice } = await import("./actions");

const waive = (reason: string, slug: unknown = "sample-alumni", id: unknown = INVOICE): Promise<WaiveInvoiceState> => {
  const fd = new FormData();
  fd.set("reason", reason);
  return waiveInvoice(slug, id, {}, fd);
};

beforeEach(() => {
  vi.clearAllMocks();
  orgs.access = "treasurer";
  db.rpcs = [];
  db.invoiceStatus = "open";
  db.error = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("waiveInvoice", () => {
  it.each(["owner", "admin", "treasurer"] as const)("a %s waives an open invoice with a reason", async (role) => {
    orgs.access = role;
    await expect(waive("  Honorary member (board resolution 12) ")).rejects.toMatchObject({
      url: `/o/sample-alumni/invoices?waived=${INVOICE}`,
    });
    expect(db.rpcs).toEqual([{ fn: "waive_invoice", args: { invoice: INVOICE, reason: "Honorary member (board resolution 12)" } }]);
  });

  it.each(["", "  ", "ab"])("a missing or too short reason (%j) is refused before the database", async (reason) => {
    const state = await waive(reason);
    expect(state.errors?.reason).toBeTruthy();
    expect(db.rpcs).toEqual([]);
  });

  it.each(["member", "platform_admin"] as const)("a %s gets 403", async (role) => {
    orgs.access = role;
    await expect(waive("Board decision")).rejects.toMatchObject({ status: 403 });
    expect(db.rpcs).toEqual([]);
  });

  it("another org's invoice is not found", async () => {
    const state = await waive("Board decision", "sample-alumni", OTHER_INVOICE);
    expect(state.message).toBe("This invoice was not found in your organization.");
    expect(db.rpcs).toEqual([]);
  });

  it("a malformed invoice id is refused", async () => {
    const state = await waive("Board decision", "sample-alumni", "../etc");
    expect(state.message).toMatch(/not found/);
    expect(db.rpcs).toEqual([]);
  });

  it.each(["paid", "waived", "void"])("a %s invoice cannot be waived", async (status) => {
    db.invoiceStatus = status;
    const state = await waive("Board decision");
    expect(state.message).toMatch(/Only open invoices/);
    expect(db.rpcs).toEqual([]);
  });

  it("explains a proof waiting for review", async () => {
    db.error = { code: "55000", message: "x", hint: "payment_pending" };
    const state = await waive("Board decision");
    expect(state).toEqual({
      message: "A payment proof for this invoice is waiting for review. Confirm or reject it first.",
      reason: "Board decision",
    });
  });
});
