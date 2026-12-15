import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";
import type { RunRenewalsState } from "./actions";

/*
 * Security tests for the "Run today's renewals now" server action. Server actions are public POST
 * endpoints whose bound arguments come back from the browser, so these call it the way a crafted
 * request would: wrong roles, an unknown or malformed slug. Supabase, the session and Next's
 * navigation helpers are fakes that record every call.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";

const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT;${url}`), { url });
  }),
  forbidden: vi.fn((): never => {
    throw Object.assign(new Error("NEXT_HTTP_ERROR_FALLBACK;403"), { status: 403 });
  }),
}));
vi.mock("next/navigation", () => nav);
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

const session = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => {
    if (!session.signedIn) nav.redirect("/login");
    return { id: "b0000000-0000-4000-8000-000000000001", email: "owner@example.com", name: "Owner", avatarUrl: null, role: "member" };
  }),
}));

const orgs = vi.hoisted(() => ({ access: "owner" as OrgAccess | null }));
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
  result: null as unknown,
  error: null as { code: string; message: string } | null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    async rpc(fn: string, args: Record<string, unknown>) {
      db.rpcs.push({ fn, args });
      return db.error ? { data: null, error: db.error } : { data: db.result, error: null };
    },
  })),
}));

const { runRenewalsNow } = await import("./actions");

const run = (slug: unknown): Promise<RunRenewalsState> => runRenewalsNow(slug);

beforeEach(() => {
  vi.clearAllMocks();
  session.signedIn = true;
  orgs.access = "owner";
  db.rpcs = [];
  db.error = null;
  db.result = { org_id: ORG_A, run_id: "x", run_on: "2026-12-10", invoices_created: 2, reminders_queued: 3, failures: 0 };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runRenewalsNow", () => {
  it.each(["owner", "admin", "treasurer"] as const)("lets a(n) %s run today's job for the slug's org", async (access) => {
    orgs.access = access;
    const state = await run("sample-alumni");
    expect(db.rpcs).toEqual([{ fn: "run_org_renewals", args: { org: ORG_A } }]);
    expect(state.ok).toBe(true);
    expect(state.message).toMatch(/2 renewal invoices created, 3 reminders queued/);
    expect(cache.revalidatePath).toHaveBeenCalledWith("/o/sample-alumni/renewals");
  });

  it.each(["member", "platform_admin"] as const)("refuses a %s with 403 and calls nothing", async (access) => {
    orgs.access = access;
    await expect(run("sample-alumni")).rejects.toMatchObject({ status: 403 });
    expect(db.rpcs).toEqual([]);
  });

  it.each([undefined, 42, { slug: "sample-alumni" }, "other-org", "Bad Slug!"])(
    "refuses a malformed or unknown slug (%s) with 403",
    async (slug) => {
      await expect(run(slug)).rejects.toMatchObject({ status: 403 });
      expect(db.rpcs).toEqual([]);
    },
  );

  it("sends signed-out callers to /login", async () => {
    session.signedIn = false;
    await expect(run("sample-alumni")).rejects.toMatchObject({ url: "/login" });
    expect(db.rpcs).toEqual([]);
  });

  it("never sends a run date: the database always uses today in Manila", async () => {
    await run("sample-alumni");
    expect(Object.keys(db.rpcs[0].args)).toEqual(["org"]);
  });

  it("announces members moved to grace and lapsed (MEM-07-2)", async () => {
    db.result = { org_id: ORG_A, run_id: "z", run_on: "2026-12-10", invoices_created: 1, reminders_queued: 0, moved_to_grace: 3, lapsed: 2, failures: 0 };
    const state = await run("sample-alumni");
    expect(state).toMatchObject({ ok: true });
    expect(state.message).toMatch(/3 members moved to grace, 2 members lapsed\.$/);
  });

  it("says when there was nothing new to do (a second run on the same day)", async () => {
    db.result = { org_id: ORG_A, run_id: "y", run_on: "2026-12-10", invoices_created: 0, reminders_queued: 0, failures: 0 };
    const state = await run("sample-alumni");
    expect(state).toMatchObject({ ok: true });
    expect(state.message).toMatch(/nothing new to do/);
  });

  it("shows a readable message without database details when the run fails", async () => {
    db.error = { code: "XX000", message: "relation membership.secret does not exist" };
    const state = await run("sample-alumni");
    expect(state).toEqual({ ok: false, message: "We could not run renewals. Please try again." });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it("explains a role refused by the database", async () => {
    db.error = { code: "42501", message: "not allowed" };
    const state = await run("sample-alumni");
    expect(state.ok).toBe(false);
    expect(state.message).toMatch(/owners, admins and treasurers/);
  });
});
