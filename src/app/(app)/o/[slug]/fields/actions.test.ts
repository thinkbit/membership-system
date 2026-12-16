import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CustomField } from "@/lib/custom-fields";
import { GOVERNMENT_ID_LABEL_MESSAGE, OPTIONS_REQUIRED_MESSAGE } from "@/lib/domain/custom-field";
import type { OrgAccess, OrgSummary } from "@/lib/orgs";

/*
 * Tests for the custom fields builder server actions (MEM-04-5). Server actions are public POST
 * endpoints whose bound arguments come back from the browser, so these tests call them the way a
 * crafted request would: wrong roles, other orgs' ids and malformed arguments. Supabase, the
 * session and Next's navigation helpers are replaced with fakes that record writes.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const ORG_B = "a0000000-0000-4000-8000-000000000002";
const FIELD_COURSE = "d0000000-0000-4000-8000-000000000011";
const FIELD_SIZE = "d0000000-0000-4000-8000-000000000012";
const FIELD_DIPLOMA = "d0000000-0000-4000-8000-000000000013";
const FIELD_IN_ORG_B = "d0000000-0000-4000-8000-000000000021";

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

const data = vi.hoisted(() => ({ fields: [] as (CustomField & { org_id: string })[], loadFails: false }));
vi.mock("@/lib/custom-fields", () => ({
  getOrgCustomFields: vi.fn(async (orgId: string) => {
    if (data.loadFails) throw new Error("load failed");
    return data.fields.filter((field) => field.org_id === orgId);
  }),
}));

type DbError = { code: string; message: string };
type Write = { table: string; op: "insert" | "update" | "delete"; values: Record<string, unknown>; filters: [string, unknown][] };

const db = vi.hoisted(() => ({
  writes: [] as unknown[],
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  audits: [] as Record<string, unknown>[],
  writeError: null as DbError | null,
  rpcError: null as DbError | null,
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
        delete() {
          Object.assign(write, { op: "delete" });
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
        return { data: { id: (write.filters.find(([c]) => c === "id")?.[1] as string) ?? "new-field-id" }, error: null };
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

const { deleteCustomField, moveCustomField, saveCustomField } = await import("./actions");

function field(
  id: string,
  orgId: string,
  label: string,
  fieldType: CustomField["field_type"],
  sortOrder: number,
  options: string[] = [],
): CustomField & { org_id: string } {
  return { id, org_id: orgId, label, field_type: fieldType, options, required: false, sort_order: sortOrder };
}

function org(slug: string, id: string, access: OrgAccess): OrgSummary {
  return {
    id,
    slug,
    name: slug,
    logoPath: null,
    primaryColor: null,
    settings: { membership_year: "calendar", grace_days: 30, directory_enabled: false, plan: "free" },
    access,
  };
}

function form(fields: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(fields)) formData.set(key, value);
  return formData;
}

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
  data.loadFails = false;
  data.fields = [
    field(FIELD_COURSE, ORG_A, "Course / Degree", "text", 1),
    field(FIELD_SIZE, ORG_A, "Shirt size", "choice", 2, ["S", "M", "L"]),
    field(FIELD_DIPLOMA, ORG_A, "Diploma copy", "file", 3),
    field(FIELD_IN_ORG_B, ORG_B, "Bike type", "choice", 1, ["Road"]),
  ];
  db.writes = [];
  db.rpcs = [];
  db.audits = [];
  db.writeError = null;
  db.rpcError = null;
});

const actions = {
  create: () => saveCustomField("org-a", null, {}, form({ label: "Year graduated", fieldType: "text" })),
  edit: () => saveCustomField("org-a", FIELD_COURSE, {}, form({ label: "Course", fieldType: "text" })),
  reorder: () => moveCustomField("org-a", FIELD_SIZE, "up"),
  remove: () => deleteCustomField("org-a", FIELD_COURSE),
};

describe("authorization: only owners and admins of the org", () => {
  it.each(["treasurer", "member", "platform_admin"] as const)(
    "returns 403 to a %s for create, edit, reorder and delete, and writes nothing",
    async (access) => {
      setAccess(access);
      for (const run of Object.values(actions)) {
        expect(await outcome(run)).toEqual({ status: 403 });
      }
      expect(db.writes).toEqual([]);
      expect(db.rpcs).toEqual([]);
    },
  );

  it("returns 403 to someone outside the org", async () => {
    for (const run of Object.values(actions)) expect(await outcome(run)).toEqual({ status: 403 });
    expect(db.writes).toEqual([]);
  });

  it("sends signed-out callers to the login page", async () => {
    session.signedIn = false;
    setAccess("owner");
    expect(await outcome(actions.create)).toEqual({ redirect: "/login" });
    expect(db.writes).toEqual([]);
  });

  it.each(["owner", "admin"] as const)("lets an %s add a field", async (access) => {
    setAccess(access);
    expect(await outcome(actions.create)).toEqual({ redirect: "/o/org-a/fields?saved=created" });
  });

  it("refuses a malformed slug argument", async () => {
    expect(await outcome(() => saveCustomField(42 as unknown as string, null, {}, form({})))).toEqual({ status: 403 });
  });
});

describe("saveCustomField", () => {
  beforeEach(() => setAccess("owner"));

  it("adds a required text field at the end of the form, in the caller's org", async () => {
    const result = await outcome(() =>
      saveCustomField("org-a", null, {}, form({ label: "  Year   graduated ", fieldType: "text", required: "on", options: "x" })),
    );
    expect(result).toEqual({ redirect: "/o/org-a/fields?saved=created" });
    expect(db.writes).toEqual([
      {
        table: "custom_fields",
        op: "insert",
        values: { label: "Year graduated", field_type: "text", required: true, options: [], org_id: ORG_A, sort_order: 4 },
        filters: [],
      },
    ]);
    expect(db.audits[0]).toMatchObject({ org_id: ORG_A, action: "custom_field.create", target_table: "custom_fields" });
  });

  it.each(["text", "choice", "date"])("adds a %s field", async (fieldType) => {
    const result = await outcome(() =>
      saveCustomField("org-a", null, {}, form({ label: "New question", fieldType, options: "A\nB" })),
    );
    expect(result).toEqual({ redirect: "/o/org-a/fields?saved=created" });
  });

  it("adds a second file field", async () => {
    const result = await outcome(() => saveCustomField("org-a", null, {}, form({ label: "Photo", fieldType: "file" })));
    expect(result).toEqual({ redirect: "/o/org-a/fields?saved=created" });
  });

  it("refuses a third file field", async () => {
    data.fields.push(field("d0000000-0000-4000-8000-000000000014", ORG_A, "Photo", "file", 4));
    const result = await outcome(() => saveCustomField("org-a", null, {}, form({ label: "Certificate", fieldType: "file" })));
    expect(result).toEqual({
      returned: expect.objectContaining({ errors: { fieldType: expect.stringMatching(/at most 2 file fields/) } }),
    });
    expect(db.writes).toEqual([]);
  });

  it("refuses a choice field without options", async () => {
    const result = await outcome(() =>
      saveCustomField("org-a", null, {}, form({ label: "Chapter", fieldType: "choice", options: " \n " })),
    );
    expect(result).toEqual({
      returned: {
        errors: { options: OPTIONS_REQUIRED_MESSAGE },
        values: { label: "Chapter", fieldType: "choice", required: false, options: " \n " },
      },
    });
    expect(db.writes).toEqual([]);
  });

  it.each(["TIN", "tin number", "  SSS   number ", "S.S.S. No.", "Passport no.", "PASSPORT #", "PhilHealth ID", "phil-health id"])(
    "blocks the government ID label %j and saves nothing",
    async (label) => {
      const result = await outcome(() => saveCustomField("org-a", null, {}, form({ label, fieldType: "text" })));
      expect(result).toEqual({ returned: expect.objectContaining({ errors: { label: GOVERNMENT_ID_LABEL_MESSAGE } }) });
      expect(db.writes).toEqual([]);
    },
  );

  it("refuses a label already used in the org, in any case", async () => {
    const result = await outcome(() => saveCustomField("org-a", null, {}, form({ label: "shirt SIZE", fieldType: "text" })));
    expect(result).toEqual({
      returned: expect.objectContaining({ errors: { label: 'A field labelled "shirt SIZE" already exists. Use a different label.' } }),
    });
  });

  it("allows a label another org uses", async () => {
    const result = await outcome(() => saveCustomField("org-a", null, {}, form({ label: "Bike type", fieldType: "text" })));
    expect(result).toEqual({ redirect: "/o/org-a/fields?saved=created" });
  });

  it("refuses more than 30 fields", async () => {
    data.fields = Array.from({ length: 30 }, (_, i) =>
      field(`d1000000-0000-4000-8000-${String(i).padStart(12, "0")}`, ORG_A, `Field ${i}`, "text", i),
    );
    const result = await outcome(() => saveCustomField("org-a", null, {}, form({ label: "One more", fieldType: "text" })));
    expect(result).toEqual({ returned: expect.objectContaining({ message: expect.stringMatching(/at most 30/) }) });
    expect(db.writes).toEqual([]);
  });

  it("edits a field of the caller's org and keeps its own label free", async () => {
    const result = await outcome(() =>
      saveCustomField("org-a", FIELD_SIZE, {}, form({ label: "Shirt size", fieldType: "choice", options: "S\nM\nL\nXL", required: "on" })),
    );
    expect(result).toEqual({ redirect: "/o/org-a/fields?saved=updated" });
    expect(db.writes).toEqual([
      {
        table: "custom_fields",
        op: "update",
        values: { label: "Shirt size", field_type: "choice", required: true, options: ["S", "M", "L", "XL"] },
        filters: [
          ["org_id", ORG_A],
          ["id", FIELD_SIZE],
        ],
      },
    ]);
  });

  it("refuses to edit another org's field or a malformed id", async () => {
    for (const id of [FIELD_IN_ORG_B, "not-a-uuid"]) {
      const result = await outcome(() => saveCustomField("org-a", id, {}, form({ label: "X", fieldType: "text" })));
      expect(result).toEqual({ returned: expect.objectContaining({ message: "That field no longer exists." }) });
    }
    expect(db.writes).toEqual([]);
  });

  it("keeps a file field's type and does not turn other fields into file fields", async () => {
    const fromFile = await outcome(() => saveCustomField("org-a", FIELD_DIPLOMA, {}, form({ label: "Diploma", fieldType: "text" })));
    const toFile = await outcome(() => saveCustomField("org-a", FIELD_COURSE, {}, form({ label: "Course", fieldType: "file" })));
    for (const result of [fromFile, toFile]) {
      expect(result).toEqual({ returned: expect.objectContaining({ errors: { fieldType: expect.stringMatching(/cannot change type/) } }) });
    }
    expect(db.writes).toEqual([]);
  });

  it.each([
    ["CF001", { label: GOVERNMENT_ID_LABEL_MESSAGE }],
    ["CF003", { fieldType: expect.stringMatching(/at most 2 file fields/) }],
    ["23505", { label: expect.stringMatching(/already exists/) }],
    ["23514", { options: expect.stringMatching(/options/) }],
  ])("explains the database refusal %s", async (code, errors) => {
    db.writeError = { code, message: "refused" };
    const result = await outcome(() => saveCustomField("org-a", null, {}, form({ label: "Year graduated", fieldType: "text" })));
    expect(result).toEqual({ returned: expect.objectContaining({ errors }) });
  });

  it("shows a retry message when the fields cannot be read", async () => {
    data.loadFails = true;
    const result = await outcome(actions.create);
    expect(result).toEqual({ returned: expect.objectContaining({ message: expect.stringMatching(/try again/) }) });
  });
});

describe("deleteCustomField", () => {
  beforeEach(() => setAccess("admin"));

  it("deletes a field of the caller's org", async () => {
    expect(await outcome(() => deleteCustomField("org-a", FIELD_COURSE))).toEqual({ redirect: "/o/org-a/fields?saved=deleted" });
    expect(db.writes).toEqual([
      { table: "custom_fields", op: "delete", values: {}, filters: [["org_id", ORG_A], ["id", FIELD_COURSE]] },
    ]);
    expect(db.audits[0]).toMatchObject({ action: "custom_field.delete", target_id: FIELD_COURSE, after: null });
  });

  it("refuses another org's field and a malformed id", async () => {
    expect(await outcome(() => deleteCustomField("org-a", FIELD_IN_ORG_B))).toEqual({
      returned: { message: "That field no longer exists." },
    });
    expect(await outcome(() => deleteCustomField("org-a", "x"))).toEqual({ returned: { message: "That field no longer exists." } });
    expect(db.writes).toEqual([]);
  });
});

describe("moveCustomField", () => {
  beforeEach(() => setAccess("owner"));

  it("swaps a field with the one above it and writes the whole order", async () => {
    expect(await outcome(() => moveCustomField("org-a", FIELD_DIPLOMA, "up"))).toEqual({ redirect: "/o/org-a/fields?saved=moved" });
    expect(db.rpcs).toEqual([
      { fn: "set_custom_field_order", args: { org: ORG_A, field_ids: [FIELD_COURSE, FIELD_DIPLOMA, FIELD_SIZE] } },
    ]);
  });

  it("writes nothing when the field is already first", async () => {
    expect(await outcome(() => moveCustomField("org-a", FIELD_COURSE, "up"))).toEqual({ redirect: "/o/org-a/fields" });
    expect(db.rpcs).toEqual([]);
  });

  it("refuses a bad direction, a malformed id or another org's field", async () => {
    expect(await outcome(() => moveCustomField("org-a", FIELD_SIZE, "sideways"))).toEqual({ redirect: "/o/org-a/fields?error=order" });
    expect(await outcome(() => moveCustomField("org-a", "x", "up"))).toEqual({ redirect: "/o/org-a/fields?error=order" });
    expect(await outcome(() => moveCustomField("org-a", FIELD_IN_ORG_B, "up"))).toEqual({ redirect: "/o/org-a/fields" });
    expect(db.rpcs).toEqual([]);
  });

  it("reports a failed write", async () => {
    db.rpcError = { code: "22023", message: "bad order" };
    expect(await outcome(() => moveCustomField("org-a", FIELD_SIZE, "down"))).toEqual({ redirect: "/o/org-a/fields?error=order" });
  });
});
