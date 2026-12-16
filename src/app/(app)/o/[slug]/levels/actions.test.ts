import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Level } from "@/lib/levels";
import type { OrgAccess, OrgSummary } from "@/lib/orgs";

/*
 * Security tests for the membership level server actions. Server actions are public POST
 * endpoints whose bound arguments come back from the browser, so these tests call them the way a
 * crafted request would: wrong roles, other orgs' ids, extra form fields and malformed arguments.
 * Supabase, the session and Next's navigation helpers are replaced with fakes that record writes.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const ORG_B = "a0000000-0000-4000-8000-000000000002";
const LEVEL_1 = "c0000000-0000-4000-8000-000000000011";
const LEVEL_2 = "c0000000-0000-4000-8000-000000000012";
const LEVEL_ARCHIVED = "c0000000-0000-4000-8000-000000000013";
const LEVEL_IN_ORG_B = "c0000000-0000-4000-8000-000000000021";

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

const orgs = vi.hoisted(() => ({ bySlug: new Map<string, OrgSummary>() }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string) => orgs.bySlug.get(slug) ?? null),
}));

const data = vi.hoisted(() => ({ levels: [] as Level[], seats: new Map<string, number>() }));
vi.mock("@/lib/levels", () => ({
  getOrgLevels: vi.fn(async (orgId: string) => data.levels.filter((level) => level.org_id === orgId)),
  getLevelSeatCounts: vi.fn(async (_orgId: string, ids: readonly string[]) => new Map(ids.map((id) => [id, data.seats.get(id) ?? 0]))),
}));

type DbError = { code: string; message: string; details?: string; hint?: string };
type Write = { table: string; op: "insert" | "update"; values: Record<string, unknown>; filters: [string, unknown][] };

const db = vi.hoisted(() => ({
  writes: [] as unknown[],
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  writeError: null as DbError | null,
  rpcError: null as DbError | null,
  audits: [] as Record<string, unknown>[],
}));

function fakeClient() {
  return {
    from(table: string) {
      const write: Write = { table, op: "insert", values: {}, filters: [] };
      const builder = {
        insert(values: Record<string, unknown>) {
          Object.assign(write, { op: "insert", values });
          return builder;
        },
        update(values: Record<string, unknown>) {
          Object.assign(write, { op: "update", values });
          return builder;
        },
        eq(column: string, value: unknown) {
          write.filters.push([column, value]);
          return builder;
        },
        select() {
          return builder;
        },
        async single() {
          return finish();
        },
        async maybeSingle() {
          return finish();
        },
      };
      function finish() {
        if (db.writeError) return { data: null, error: db.writeError };
        db.writes.push(write);
        return { data: { id: (write.filters.find(([c]) => c === "id")?.[1] as string) ?? "new-level-id" }, error: null };
      }
      return builder;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      if (fn === "log_audit") {
        db.audits.push(args);
        return { data: "audit-id", error: null };
      }
      if (db.rpcError) return { data: null, error: db.rpcError };
      db.rpcs.push({ fn, args });
      return { data: null, error: null };
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fakeClient()) }));

const { moveLevel, saveLevel, setLevelArchived } = await import("./actions");

function level(id: string, orgId: string, name: string, sortOrder: number, active = true): Level {
  return {
    id,
    org_id: orgId,
    name,
    description: null,
    dues_centavos: 150000,
    period: "year",
    approval: "auto",
    max_members: null,
    active,
    sort_order: sortOrder,
  };
}

function org(slug: string, id: string, access: OrgAccess): OrgSummary {
  return { id, slug, name: slug, logoPath: null, primaryColor: null, settings: { membership_year: "calendar", grace_days: 30, directory_enabled: false, plan: "free" }, access };
}

function form(fields: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.set(key, value);
  return formData;
}

const validFields = {
  name: "Gold",
  description: "",
  dues: "1,200.00",
  period: "year",
  approval: "review",
  maxMembers: "",
};

/** Runs an action and reports how it ended: a returned state, a redirect, or a 403. */
async function outcome(run: () => Promise<unknown>) {
  try {
    return { returned: await run() };
  } catch (error) {
    const signal = error as { url?: string; status?: number };
    if (signal.status === 403) return { status: 403 };
    if (signal.url) return { redirect: signal.url };
    throw error;
  }
}

function setAccess(access: OrgAccess) {
  orgs.bySlug.set("org-a", org("org-a", ORG_A, access));
}

beforeEach(() => {
  vi.clearAllMocks();
  session.signedIn = true;
  orgs.bySlug.clear();
  orgs.bySlug.set("org-b", org("org-b", ORG_B, "owner"));
  data.levels = [
    level(LEVEL_1, ORG_A, "Regular", 1),
    level(LEVEL_2, ORG_A, "Student", 2),
    level(LEVEL_ARCHIVED, ORG_A, "Old", 3, false),
    level(LEVEL_IN_ORG_B, ORG_B, "Rider", 1),
  ];
  data.seats = new Map();
  db.writes = [];
  db.rpcs = [];
  db.writeError = null;
  db.rpcError = null;
  db.audits = [];
});

const actions = {
  create: () => saveLevel("org-a", null, {}, form(validFields)),
  edit: () => saveLevel("org-a", LEVEL_1, {}, form(validFields)),
  reorder: () => moveLevel("org-a", LEVEL_2, "up"),
  archive: () => setLevelArchived("org-a", LEVEL_1, true),
};

describe("authorization: only owners and admins of the org", () => {
  it.each(["treasurer", "member", "platform_admin"] as const)(
    "returns 403 to a %s for create, edit, reorder and archive, and writes nothing",
    async (access) => {
      setAccess(access);
      for (const run of Object.values(actions)) {
        expect(await outcome(run)).toEqual({ status: 403 });
      }
      expect(db.writes).toEqual([]);
      expect(db.rpcs).toEqual([]);
    },
  );

  it("returns 403 to someone outside the org (the org lookup finds nothing)", async () => {
    for (const run of Object.values(actions)) {
      expect(await outcome(run)).toEqual({ status: 403 });
    }
    expect(db.writes).toEqual([]);
  });

  it.each([123, null, { slug: "org-a" }, "../org-a", "ORG-A"])("returns 403 for a malformed slug %j", async (slug) => {
    setAccess("owner");
    expect(await outcome(() => saveLevel(slug as string, null, {}, form(validFields)))).toEqual({ status: 403 });
    expect(await outcome(() => setLevelArchived(slug as string, LEVEL_1, true))).toEqual({ status: 403 });
    expect(await outcome(() => moveLevel(slug as string, LEVEL_2, "up"))).toEqual({ status: 403 });
    expect(db.writes).toEqual([]);
  });

  it("sends a signed-out caller to /login before anything else", async () => {
    session.signedIn = false;
    setAccess("owner");
    for (const run of Object.values(actions)) {
      expect(await outcome(run)).toEqual({ redirect: "/login" });
    }
    expect(db.writes).toEqual([]);
  });

  it.each(["owner", "admin"] as const)("lets an org %s create, edit, reorder and archive", async (access) => {
    setAccess(access);
    expect(await outcome(actions.create)).toEqual({ redirect: "/o/org-a/levels?saved=created" });
    expect(await outcome(actions.edit)).toEqual({ redirect: "/o/org-a/levels?saved=updated" });
    expect(await outcome(actions.reorder)).toEqual({ redirect: `/o/org-a/levels?saved=moved&level=${LEVEL_2}&dir=up` });
    expect(await outcome(actions.archive)).toEqual({ redirect: "/o/org-a/levels?saved=archived" });
    expect(db.writes).toHaveLength(3);
    expect(db.rpcs).toEqual([
      { fn: "set_level_order", args: { org: ORG_A, level_ids: [LEVEL_2, LEVEL_1, LEVEL_ARCHIVED] } },
    ]);
  });
});

describe("server-side validation of every field", () => {
  beforeEach(() => setAccess("owner"));

  it.each([
    ["-1", "Dues cannot be negative."],
    ["-1200.00", "Dues cannot be negative."],
    ["1200.005", "Use at most two decimal places (centavos)."],
    ["0.001", "Use at most two decimal places (centavos)."],
    ["1e3", "Enter a valid amount in pesos, like 1,500.50."],
  ])("refuses dues %j posted directly, without writing", async (dues) => {
    const result = await saveLevel("org-a", null, {}, form({ ...validFields, dues }));
    expect(result.errors?.dues).toBeTruthy();
    expect(db.writes).toEqual([]);
  });

  it("refuses an unknown period, approval, an empty name and a bad maximum", async () => {
    const result = await saveLevel(
      "org-a",
      null,
      {},
      form({ ...validFields, name: " ", period: "weekly", approval: "yes", maxMembers: "0" }),
    );
    expect(Object.keys(result.errors ?? {}).sort()).toEqual(["approval", "maxMembers", "name", "period"]);
    expect(db.writes).toEqual([]);
  });

  it("writes dues of 1,200.00 as 120000 integer centavos", async () => {
    await outcome(actions.create);
    expect(db.writes[0]).toMatchObject({ op: "insert", values: { dues_centavos: 120000, period: "year" } });
  });

  it("refuses a level id that is not a uuid", async () => {
    const result = await saveLevel("org-a", "1 or 1=1", {}, form(validFields));
    expect(result.message).toBe("That level no longer exists.");
    expect(db.writes).toEqual([]);
  });

  it("refuses a request that is not a form", async () => {
    const result = await saveLevel("org-a", null, {}, { name: "Gold" } as unknown as FormData);
    expect(result.message).toBe("That request was not valid. Reload the page and try again.");
    expect(db.writes).toEqual([]);
  });

  // Fix: `archive` came from the browser unchecked, so a crafted "false" (a truthy string)
  // archived the level instead of restoring it.
  it.each(["false", "true", 0, null])("refuses an archive flag of %j that is not a boolean", async (flag) => {
    const result = await outcome(() => setLevelArchived("org-a", LEVEL_1, flag as unknown as boolean));
    expect(result).toEqual({ returned: { message: "That request was not valid. Reload the page and try again." } });
    expect(db.writes).toEqual([]);
  });

  it("refuses an unknown move direction", async () => {
    expect(await outcome(() => moveLevel("org-a", LEVEL_2, "top"))).toEqual({ redirect: "/o/org-a/levels?error=order" });
    expect(db.rpcs).toEqual([]);
  });
});

describe("a crafted org_id cannot create or move a level into another org", () => {
  beforeEach(() => setAccess("owner"));

  it("ignores org_id and other extra fields in a create request", async () => {
    await outcome(() =>
      saveLevel("org-a", null, {}, form({ ...validFields, org_id: ORG_B, id: LEVEL_IN_ORG_B, active: "false", sort_order: "-5" })),
    );
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0]).toMatchObject({ op: "insert", values: { org_id: ORG_A, active: true, sort_order: 4 } });
    expect((db.writes[0] as Write).values).not.toHaveProperty("id");
  });

  it("never sends org_id in an edit, and scopes the update to the caller's org", async () => {
    await outcome(() => saveLevel("org-a", LEVEL_1, {}, form({ ...validFields, org_id: ORG_B })));
    const write = db.writes[0] as Write;
    expect(write.op).toBe("update");
    expect(write.values).not.toHaveProperty("org_id");
    expect(write.filters).toEqual([
      ["org_id", ORG_A],
      ["id", LEVEL_1],
    ]);
  });

  it("cannot edit, archive or reorder another org's level through its own org's slug", async () => {
    expect(await saveLevel("org-a", LEVEL_IN_ORG_B, {}, form(validFields))).toMatchObject({
      message: "That level no longer exists.",
    });
    await outcome(() => setLevelArchived("org-a", LEVEL_IN_ORG_B, true));
    expect(await outcome(() => moveLevel("org-a", LEVEL_IN_ORG_B, "up"))).toEqual({ redirect: "/o/org-a/levels" });
    // The archive update is filtered by the caller's org, so it cannot reach the org B row.
    expect(db.writes).toEqual([
      { table: "membership_levels", op: "update", values: { active: false }, filters: [["org_id", ORG_A], ["id", LEVEL_IN_ORG_B]] },
    ]);
    expect(db.rpcs).toEqual([]);
  });
});

describe("failed saves show a plain message", () => {
  beforeEach(() => setAccess("owner"));

  const leaky: DbError = {
    code: "23514",
    message: 'new row for relation "membership_levels" violates check constraint "membership_levels_dues_nonnegative"',
    details: "Failing row contains (c0000000-..., a0000000-...)",
    hint: "select * from membership.membership_levels",
  };

  function expectPlain(text: unknown) {
    const message = String(text);
    expect(message).not.toMatch(/membership_levels|constraint|relation|violates|select|23514|a0000000/i);
  }

  it.each([
    ["create", actions.create],
    ["edit", actions.edit],
  ])("on %s", async (_name, run) => {
    db.writeError = leaky;
    const result = (await run()) as { message?: string };
    expect(result.message).toBe("We could not save the level. Please try again.");
    expectPlain(result.message);
  });

  it("on archive", async () => {
    db.writeError = leaky;
    const result = await setLevelArchived("org-a", LEVEL_1, true);
    expect(result).toEqual({ message: "We could not archive the level. Please try again." });
    expectPlain(result.message);
  });

  it("on reorder", async () => {
    db.rpcError = { ...leaky, code: "22023", message: "level_ids must list every level of the organization once" };
    const result = await outcome(actions.reorder);
    expect(result).toEqual({ redirect: "/o/org-a/levels?error=order" });
    expectPlain(result.redirect);
  });

  it("turns a duplicate-name violation into a field message without the index name", async () => {
    db.writeError = { code: "23505", message: 'duplicate key value violates unique constraint "membership_levels_org_name_key"' };
    const result = await saveLevel("org-a", null, {}, form({ ...validFields, name: "Platinum" }));
    expect(result.errors).toEqual({ name: 'A level named "Platinum" already exists in this organization.' });
    expectPlain(result.errors?.name);
  });
});

/*
 * MEM-02-5: creating, editing and archiving a level are logged by the database trigger
 * membership_levels_audit (one row with before/after, see supabase/tests/audit_log_viewer.test.sql).
 * The actions must not log them again, or the owner would see two rows per change. A reorder only
 * changes sort_order, which the trigger ignores, so the action logs it as one row itself.
 */
describe("audit: exactly one audit row per level action", () => {
  beforeEach(() => setAccess("owner"));

  it.each(["create", "edit", "archive"] as const)("%s leaves the audit row to the database trigger", async (name) => {
    const result = await outcome(actions[name]);
    expect(result).toHaveProperty("redirect");
    expect(db.writes).toHaveLength(1);
    expect(db.audits).toEqual([]);
  });

  it("reorder writes one membership_level.reorder row with the order before and after", async () => {
    const result = await outcome(actions.reorder);
    expect(result).toEqual({ redirect: `/o/org-a/levels?saved=moved&level=${LEVEL_2}&dir=up` });
    expect(db.audits).toEqual([
      {
        org_id: ORG_A,
        action: "membership_level.reorder",
        target_table: "membership_levels",
        target_id: LEVEL_2,
        before: { order: [LEVEL_1, LEVEL_2] },
        after: { order: [LEVEL_2, LEVEL_1] },
      },
    ]);
  });
});
