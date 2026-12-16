import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";
import type { BoardReminderState } from "./actions";

/*
 * Security tests for the renewals board reminder server action (MEM-07-5). Server actions are public POST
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

const { sendBoardReminders } = await import("./actions");

const send = (slug: unknown, segment: unknown = "grace"): Promise<BoardReminderState> => sendBoardReminders(slug, segment);

beforeEach(() => {
  vi.clearAllMocks();
  session.signedIn = true;
  orgs.access = "owner";
  db.rpcs = [];
  db.error = null;
  db.result = 12;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("sendBoardReminders", () => {
  it.each(["owner", "admin"] as const)("lets a(n) %s queue reminders for one list of the slug's org", async (access) => {
    orgs.access = access;
    const state = await send("sample-alumni", "grace");
    expect(db.rpcs).toEqual([{ fn: "send_renewal_board_reminders", args: { p_org: ORG_A, p_segment: "grace" } }]);
    expect(state).toEqual({
      ok: true,
      queued: 12,
      message: "12 reminder emails queued for members in grace. They are in the Outbox; no real email is sent.",
    });
    expect(cache.revalidatePath).toHaveBeenCalledWith("/o/sample-alumni/renewals/board");
  });

  it.each(["due", "grace", "lapsed"] as const)("sends the %s segment as chosen", async (segment) => {
    await send("sample-alumni", segment);
    expect(db.rpcs[0].args).toEqual({ p_org: ORG_A, p_segment: segment });
  });

  it.each(["treasurer", "member", "platform_admin"] as const)("refuses a %s with 403 and queues nothing", async (access) => {
    orgs.access = access;
    await expect(send("sample-alumni")).rejects.toMatchObject({ status: 403 });
    expect(db.rpcs).toEqual([]);
  });

  it.each([undefined, 42, { slug: "sample-alumni" }, "other-org", "Bad Slug!"])(
    "refuses a malformed or unknown slug (%s) with 403",
    async (slug) => {
      await expect(send(slug)).rejects.toMatchObject({ status: 403 });
      expect(db.rpcs).toEqual([]);
    },
  );

  it.each(["everyone", "", null, 1, ["grace"], "GRACE"])("refuses an unknown segment (%s) without calling the database", async (segment) => {
    const state = await send("sample-alumni", segment);
    expect(state.ok).toBe(false);
    expect(db.rpcs).toEqual([]);
  });

  it("sends signed-out callers to /login", async () => {
    session.signedIn = false;
    await expect(send("sample-alumni")).rejects.toMatchObject({ url: "/login" });
    expect(db.rpcs).toEqual([]);
  });

  it("never sends addresses, member ids or a date: the database picks the members", async () => {
    await send("sample-alumni", "due");
    expect(Object.keys(db.rpcs[0].args).sort()).toEqual(["p_org", "p_segment"]);
  });

  it("says when the list was empty", async () => {
    db.result = 0;
    const state = await send("sample-alumni", "lapsed");
    expect(state).toMatchObject({ ok: true, queued: 0 });
    expect(state.message).toBe('No reminder was queued: the list "Lapsed this month" is empty now.');
  });

  it("shows a readable message without database details when sending fails", async () => {
    db.error = { code: "XX000", message: "relation membership.secret does not exist" };
    const state = await send("sample-alumni");
    expect(state).toEqual({ ok: false, message: "We could not queue the reminders. Please try again." });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it("explains a role refused by the database", async () => {
    db.error = { code: "42501", message: "not allowed" };
    const state = await send("sample-alumni");
    expect(state).toEqual({ ok: false, message: "Only owners and admins of this organization can send reminders." });
  });
});
