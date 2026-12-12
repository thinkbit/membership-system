import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";
import type { ReviewFormState } from "./actions";

/*
 * Security tests for the review queue server action. Server actions are public POST endpoints
 * whose bound arguments come back from the browser, so these call it the way a crafted request
 * would: wrong roles, another org's application, malformed ids and decisions. Supabase, the session
 * and Next's navigation helpers are fakes that record every call.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const APP_A = "e0000000-0000-4000-8000-0000000000a1";
const APP_DECIDED = "e0000000-0000-4000-8000-0000000000a2";
const APP_IN_ORG_B = "e0000000-0000-4000-8000-0000000000b1";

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

type DbError = { code: string; message: string };
const db = vi.hoisted(() => ({
  // Applications the fake database holds: id -> org and status.
  applications: new Map<string, { org_id: string; status: string }>(),
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  rpcError: null as DbError | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from() {
      const filters = new Map<string, unknown>();
      const builder = {
        select: () => builder,
        eq(column: string, value: unknown) {
          filters.set(column, value);
          return builder;
        },
        async maybeSingle() {
          const id = filters.get("id") as string;
          const row = db.applications.get(id);
          if (!row || row.org_id !== filters.get("org_id")) return { data: null, error: null };
          return { data: { id, status: row.status }, error: null };
        },
      };
      return builder;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      if (db.rpcError) return { data: null, error: db.rpcError };
      db.rpcs.push({ fn, args });
      return {
        data:
          args.decision === "approve"
            ? { status: "approved", member_no: "SAA-00042", invoice_no: "INV-00101" }
            : { status: "rejected" },
        error: null,
      };
    },
  })),
}));

const { reviewApplication } = await import("./actions");

function form(entries: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(entries)) formData.set(key, value);
  return formData;
}

async function review(entries: Record<string, string>, { slug = "sample-alumni" as unknown, appId = APP_A as unknown } = {}) {
  return reviewApplication(slug, appId, {} as ReviewFormState, form(entries));
}

beforeEach(() => {
  session.signedIn = true;
  orgs.access = "owner";
  db.applications = new Map([
    [APP_A, { org_id: ORG_A, status: "submitted" }],
    [APP_DECIDED, { org_id: ORG_A, status: "approved" }],
    [APP_IN_ORG_B, { org_id: "a0000000-0000-4000-8000-000000000002", status: "submitted" }],
  ]);
  db.rpcs = [];
  db.rpcError = null;
  nav.redirect.mockClear();
  nav.forbidden.mockClear();
});

describe("reviewApplication: who may decide", () => {
  it.each<OrgAccess>(["owner", "admin"])("lets an %s approve, then reloads the queue with a confirmation", async (access) => {
    orgs.access = access;
    await expect(review({ decision: "approve", notes: "Welcome" })).rejects.toMatchObject({
      url: `/o/sample-alumni/applications?decided=${APP_A}`,
    });
    expect(db.rpcs).toEqual([
      { fn: "review_application", args: { application: APP_A, decision: "approve", notes: "Welcome" } },
    ]);
  });

  it.each<OrgAccess>(["treasurer", "member", "platform_admin"])("returns 403 to a %s and writes nothing", async (access) => {
    orgs.access = access;
    await expect(review({ decision: "approve" })).rejects.toMatchObject({ status: 403 });
    expect(db.rpcs).toHaveLength(0);
  });

  it.each([["unknown-club"], [123], [null]])("returns 403 for an unknown or malformed slug: %j", async (slug) => {
    await expect(review({ decision: "approve" }, { slug })).rejects.toMatchObject({ status: 403 });
    expect(db.rpcs).toHaveLength(0);
  });

  it("sends signed-out callers to /login", async () => {
    session.signedIn = false;
    await expect(review({ decision: "approve" })).rejects.toMatchObject({ url: "/login" });
    expect(db.rpcs).toHaveLength(0);
  });
});

describe("reviewApplication: input", () => {
  it("rejects with a trimmed note", async () => {
    await expect(review({ decision: "reject", notes: "  Not a graduate.  " })).rejects.toMatchObject({
      url: expect.stringContaining("decided="),
    });
    expect(db.rpcs[0].args).toEqual({ application: APP_A, decision: "reject", notes: "Not a graduate." });
  });

  it("requires a note to reject, keeping what was typed", async () => {
    const state = await review({ decision: "reject", notes: "  " });
    expect(state).toEqual({ errors: { notes: expect.stringMatching(/note/) }, notes: "  " });
    expect(db.rpcs).toHaveLength(0);
  });

  it.each(["", "delete", "APPROVE"])("refuses the decision %j", async (decision) => {
    const state = await review({ decision });
    expect(state.errors?.decision).toBeDefined();
    expect(db.rpcs).toHaveLength(0);
  });

  it.each([["not-a-uuid"], [42], [null]])("refuses a malformed application id: %j", async (appId) => {
    const state = await review({ decision: "approve" }, { appId });
    expect(state.message).toMatch(/not valid/);
    expect(db.rpcs).toHaveLength(0);
  });

  it("refuses another org's application, even with a valid id", async () => {
    const state = await review({ decision: "approve" }, { appId: APP_IN_ORG_B });
    expect(state.message).toMatch(/no longer exists/);
    expect(db.rpcs).toHaveLength(0);
  });

  it("refuses an application that was already decided", async () => {
    const state = await review({ decision: "approve" }, { appId: APP_DECIDED });
    expect(state.message).toMatch(/already decided/);
    expect(db.rpcs).toHaveLength(0);
  });
});

describe("reviewApplication: database errors", () => {
  it.each([
    ["ML001", 'The level "Associate" is full: it allows at most 2 members.', /is full/],
    ["23505", "duplicate key", /already exists/],
    ["AP001", "already approved", /already decided/],
  ])("shows a readable message for %s and stays on the page", async (code, message, expected) => {
    db.rpcError = { code, message };
    const state = await review({ decision: "approve", notes: "ok" });
    expect(state).toEqual({ message: expect.stringMatching(expected), notes: "ok" });
    expect(nav.redirect).not.toHaveBeenCalled();
  });

  it("hides unexpected database messages", async () => {
    db.rpcError = { code: "XX000", message: "internal detail" };
    vi.spyOn(console, "error").mockImplementation(() => {});
    const state = await review({ decision: "approve" });
    expect(state.message).toBe("We could not save the decision. Please try again.");
  });
});

describe("reviewApplication: double approval (MEM-04-3)", () => {
  it("approves once when the same application is sent twice (double-click, two tabs)", async () => {
    // Both tabs loaded the queue while the application was submitted. The first call wins; the
    // database then refuses the second (review_application raises AP001 after its row lock).
    await expect(review({ decision: "approve" })).rejects.toMatchObject({
      url: `/o/sample-alumni/applications?decided=${APP_A}`,
    });
    db.rpcError = { code: "AP001", message: "This application was already approved." };
    const second = await review({ decision: "approve" });

    expect(db.rpcs).toHaveLength(1);
    expect(second.message).toMatch(/already decided/);
    expect(nav.redirect).toHaveBeenCalledTimes(1);
  });
});

