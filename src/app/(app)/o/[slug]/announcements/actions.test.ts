import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";

/*
 * MEM-09-3 security tests for the announcement server actions. They are called the way a crafted
 * request would call them: wrong roles, another org's level ids, a second submit of the same
 * form, malformed ids. Supabase, the session and Next's navigation helpers are fakes that record
 * every write and RPC.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const ANN = "e9200000-0000-4000-8000-000000000001";
const GOLD = "c0000000-0000-4000-8000-0000000000a1";
const ORG_B_LEVEL = "c0000000-0000-4000-8000-000000000022";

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
  requireUser: vi.fn(async () => ({ id: "b0000000-0000-4000-8000-000000000001", email: "mem09.owner@example.com", name: "Owner", avatarUrl: null, role: "member" })),
}));

const orgs = vi.hoisted(() => ({ bySlug: new Map<string, OrgSummary>() }));
vi.mock("@/lib/orgs", () => ({ getOrganizationBySlug: vi.fn(async (slug: string) => orgs.bySlug.get(slug) ?? null) }));

vi.mock("@/lib/levels", () => ({
  getOrgLevels: vi.fn(async (orgId: string) => (orgId === ORG_A ? [{ id: GOLD, name: "Gold", active: true }] : [])),
}));

type Call = { table: string; op: string; values: unknown; filters: [string, unknown][] };
type DbError = { code: string; message: string; hint?: string };

const db = vi.hoisted(() => ({
  calls: [] as Call[],
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  /** The announcement as the database has it (null: does not exist yet). */
  existing: null as { id: string; sent_at: string | null } | null,
  insertError: null as DbError | null,
  rpcError: null as DbError | null,
  sentCount: 3,
}));

function fakeClient() {
  return {
    from(table: string) {
      const call: Call = { table, op: "select", values: null, filters: [] };
      const builder = {
        select() {
          return builder;
        },
        insert(values: unknown) {
          Object.assign(call, { op: "insert", values });
          return builder;
        },
        update(values: unknown) {
          Object.assign(call, { op: "update", values });
          return builder;
        },
        delete() {
          call.op = "delete";
          return builder;
        },
        eq(column: string, value: unknown) {
          call.filters.push([column, value]);
          return builder;
        },
        is(column: string, value: unknown) {
          call.filters.push([column, value]);
          return builder;
        },
        async maybeSingle() {
          db.calls.push(call);
          if (call.op === "delete") return { data: db.existing && !db.existing.sent_at ? { id: db.existing.id } : null, error: null };
          return { data: db.existing, error: null };
        },
        then(resolve: (value: { error: DbError | null }) => void) {
          db.calls.push(call);
          if (call.op === "insert") {
            if (db.insertError) return resolve({ error: db.insertError });
            db.existing = { id: (call.values as { id: string }).id, sent_at: null };
          }
          resolve({ error: null });
        },
      };
      return builder;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      db.rpcs.push({ fn, args });
      if (db.rpcError) return { data: null, error: db.rpcError };
      // Like send_announcement(): the second call for the same announcement is refused.
      if (db.existing?.sent_at) return { data: null, error: { code: "55000", message: "announcement already sent" } };
      if (db.existing) db.existing.sent_at = "2026-12-16T01:00:00Z";
      return { data: db.sentCount, error: null };
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fakeClient()) }));

const { deleteAnnouncementDraft, saveAnnouncement } = await import("./actions");

function org(access: OrgAccess): OrgSummary {
  return { id: ORG_A, slug: "sample-alumni", name: "Sample Alumni", logoPath: null, primaryColor: null, settings: {} as OrgSummary["settings"], access };
}

function form(fields: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    for (const v of Array.isArray(value) ? value : [value]) data.append(key, v);
  }
  return data;
}

const VALID = { subject: "Reunion", body: "Hi {{name}}", levelIds: [GOLD], statuses: ["active"], batch: "2010" };

async function outcome(promise: Promise<unknown>): Promise<unknown> {
  try {
    return await promise;
  } catch (error) {
    const e = error as { status?: number; url?: string };
    return e.status ?? e.url ?? error;
  }
}

beforeEach(() => {
  orgs.bySlug.clear();
  db.calls = [];
  db.rpcs = [];
  db.existing = null;
  db.insertError = null;
  db.rpcError = null;
});

describe("who may write and send announcements", () => {
  for (const access of ["treasurer", "member", "platform_admin"] as const) {
    it(`gives a ${access} 403 and writes or sends nothing`, async () => {
      orgs.bySlug.set("sample-alumni", org(access));
      expect(await outcome(saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, intent: "send" })))).toBe(403);
      expect(await outcome(deleteAnnouncementDraft("sample-alumni", ANN))).toBe(403);
      expect(db.calls).toEqual([]);
      expect(db.rpcs).toEqual([]);
    });
  }

  it("gives 403 for another org's slug", async () => {
    expect(await outcome(saveAnnouncement("sample-cycling", ANN, {}, form(VALID)))).toBe(403);
    expect(db.calls).toEqual([]);
  });
});

describe("saveAnnouncement", () => {
  beforeEach(() => orgs.bySlug.set("sample-alumni", org("admin")));

  it("refuses a segment with a level id from another org, writing and sending nothing", async () => {
    const result = await saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, levelIds: [GOLD, ORG_B_LEVEL], intent: "send" }));
    expect(result).toMatchObject({ errors: { levelIds: "Choose levels of this organization." } });
    expect(db.calls).toEqual([]);
    expect(db.rpcs).toEqual([]);
  });

  it("saves a draft in the org from the slug (not from the form) and does not send it", async () => {
    const result = await outcome(saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, org_id: "a0000000-0000-4000-8000-000000000002", sent_at: "2026-01-01" })));
    expect(result).toBe(`/o/sample-alumni/announcements/${ANN}?saved=draft`);
    const insert = db.calls.find((c) => c.op === "insert");
    expect(insert?.values).toEqual({
      subject: "Reunion",
      body: "Hi {{name}}",
      segment: { level_ids: [GOLD], statuses: ["active"], batch: "2010" },
      id: ANN,
      org_id: ORG_A,
      created_by: "b0000000-0000-4000-8000-000000000001",
    });
    expect(db.rpcs).toEqual([]);
  });

  it("sends once: submitting the same form twice queues nothing twice", async () => {
    const first = await outcome(saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, intent: "send" })));
    expect(first).toBe("/o/sample-alumni/announcements?saved=sent&count=3");
    const second = await saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, intent: "send" }));
    expect(second.message).toBe("This announcement was already sent. It is in the sent log.");
    expect(db.rpcs).toEqual([{ fn: "send_announcement", args: { p_announcement: ANN } }]);
    expect(db.calls.filter((c) => c.op === "insert")).toHaveLength(1);
  });

  it("uses the first insert when two submits race (unique violation)", async () => {
    db.insertError = { code: "23505", message: "duplicate key" };
    db.existing = null;
    // The fake "winner" lookup returns nothing, so the request is refused rather than trusted.
    const result = await saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, intent: "send" }));
    expect(result.message).toBe("That request was not valid. Reload the page and try again.");
    expect(db.rpcs).toEqual([]);
  });

  it("explains a refused send without database details", async () => {
    db.rpcError = { code: "22023", message: "no recipients", hint: "no_recipients" };
    expect((await saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, intent: "send" }))).message).toMatch(/^No members are in this segment/);
    db.rpcError = { code: "22023", message: "segment has a level that is not in this organization" };
    expect((await saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, intent: "send" }))).message).toMatch(/^A level in this segment/);
    db.rpcError = { code: "XX000", message: "relation membership.secret does not exist" };
    expect((await saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, intent: "send" }))).message).toBe(
      "We could not send the announcement. Please try again.",
    );
  });

  it("rejects malformed ids, intents and unknown merge fields", async () => {
    expect((await saveAnnouncement("sample-alumni", "1; drop table", {}, form(VALID))).message).toBe(
      "That request was not valid. Reload the page and try again.",
    );
    expect((await saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, intent: "send-all" }))).message).toBe(
      "That request was not valid. Reload the page and try again.",
    );
    const tin = await saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, body: "TIN {{tin}}" }));
    expect(tin.errors?.body).toContain("Unknown merge field {{tin}}");
    expect(db.calls).toEqual([]);
  });

  it("refuses to change an announcement that was already sent", async () => {
    db.existing = { id: ANN, sent_at: "2026-12-16T01:00:00Z" };
    const result = await saveAnnouncement("sample-alumni", ANN, {}, form({ ...VALID, intent: "draft" }));
    expect(result.message).toBe("This announcement was already sent. It is in the sent log.");
    expect(db.calls.filter((c) => c.op !== "select")).toEqual([]);
  });
});

describe("deleteAnnouncementDraft", () => {
  it("deletes only a draft of the org", async () => {
    orgs.bySlug.set("sample-alumni", org("owner"));
    db.existing = { id: ANN, sent_at: null };
    expect(await outcome(deleteAnnouncementDraft("sample-alumni", ANN))).toBe("/o/sample-alumni/announcements?saved=deleted");
    expect(db.calls[0]).toMatchObject({ op: "delete", filters: [["org_id", ORG_A], ["id", ANN], ["sent_at", null]] });
  });
});
