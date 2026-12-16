import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";

/*
 * Security tests for the email template server actions (MEM-09-1). Server actions are public POST
 * endpoints whose bound arguments come back from the browser, so these call them the way a crafted
 * request would: wrong roles, other orgs, extra form fields and malformed ids. Supabase, the
 * session and Next's navigation helpers are fakes that record what would be written.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const TEMPLATE = "e9000000-0000-4000-8000-000000000001";
const MEMBER = "f0000000-0000-4000-8000-000000000001";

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
    return { id: "b0000000-0000-4000-8000-000000000001", email: "mem09.owner@example.com", name: "Owner", avatarUrl: null, role: "member" };
  }),
}));

const orgs = vi.hoisted(() => ({ bySlug: new Map<string, OrgSummary>() }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string) => orgs.bySlug.get(slug) ?? null),
}));

type DbError = { code: string; message: string };
type Write = { table: string; op: string; values: Record<string, unknown> | null; filters: [string, unknown][] };

const db = vi.hoisted(() => ({
  writes: [] as Write[],
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  writeError: null as DbError | null,
  rpcError: null as DbError | null,
  noRow: false,
}));

function fakeClient() {
  return {
    from(table: string) {
      const write: Write = { table, op: "select", values: null, filters: [] };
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
          write.op = "delete";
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
        if (db.noRow) return { data: null, error: null };
        return { data: { id: (write.filters.find(([c]) => c === "id")?.[1] as string) ?? "new-template-id", name: "Old" }, error: null };
      }
      return builder;
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      if (fn === "log_audit") return { data: "audit-id", error: null };
      if (db.rpcError) return { data: null, error: db.rpcError };
      db.rpcs.push({ fn, args });
      return { data: "outbox-id", error: null };
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fakeClient()) }));

const { deleteTemplate, saveTemplate, sendTemplateToMember } = await import("./actions");

function org(access: OrgAccess): OrgSummary {
  return { id: ORG_A, slug: "sample-alumni", name: "Sample Alumni", logoPath: null, primaryColor: null, settings: {} as OrgSummary["settings"], access };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const VALID = { name: "Dues reminder", subject: "Dues for {{name}}", body: "Hi {{name}}, please pay {{amount}}." };

async function status(promise: Promise<unknown>): Promise<number | string> {
  try {
    await promise;
    return "ok";
  } catch (error) {
    const e = error as { status?: number; url?: string };
    return e.status ?? e.url ?? "error";
  }
}

beforeEach(() => {
  orgs.bySlug.clear();
  db.writes = [];
  db.rpcs = [];
  db.writeError = null;
  db.rpcError = null;
  db.noRow = false;
  session.signedIn = true;
});

describe("who may use the template actions", () => {
  for (const access of ["treasurer", "member", "platform_admin"] as const) {
    it(`gives a ${access} 403 and writes nothing`, async () => {
      orgs.bySlug.set("sample-alumni", org(access));
      expect(await status(saveTemplate("sample-alumni", null, {}, form(VALID)))).toBe(403);
      expect(await status(deleteTemplate("sample-alumni", TEMPLATE))).toBe(403);
      expect(await status(sendTemplateToMember("sample-alumni", TEMPLATE, {}, form({ memberId: MEMBER })))).toBe(403);
      expect(db.writes).toEqual([]);
      expect(db.rpcs).toEqual([]);
    });
  }

  it("gives 403 for an org the caller is not part of, or a malformed slug", async () => {
    expect(await status(saveTemplate("other-org", null, {}, form(VALID)))).toBe(403);
    expect(await status(saveTemplate({ slug: "x" } as unknown as string, null, {}, form(VALID)))).toBe(403);
    expect(db.writes).toEqual([]);
  });

  it("sends signed-out callers to the sign-in page", async () => {
    session.signedIn = false;
    expect(await status(saveTemplate("sample-alumni", null, {}, form(VALID)))).toBe("/login");
  });
});

describe("saveTemplate", () => {
  beforeEach(() => orgs.bySlug.set("sample-alumni", org("admin")));

  it("creates a template in the org from the slug, ignoring an org id in the form", async () => {
    const result = await status(saveTemplate("sample-alumni", null, {}, form({ ...VALID, org_id: "a0000000-0000-4000-8000-000000000002" })));
    expect(result).toBe("/o/sample-alumni/templates?saved=created");
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0]).toMatchObject({ table: "email_templates", op: "insert", values: { ...VALID, org_id: ORG_A } });
  });

  it("refuses an unknown merge field such as {{tin}} with a message, writing nothing", async () => {
    const result = await saveTemplate("sample-alumni", null, {}, form({ ...VALID, body: "Your TIN: {{tin}}" }));
    expect(result.errors?.body).toBe("Unknown merge field {{tin}}. Use only {{name}}, {{level}}, {{expiry}}, {{amount}} and {{org}}.");
    expect(result.values?.body).toBe("Your TIN: {{tin}}");
    expect(db.writes).toEqual([]);
  });

  it("updates only within the org and reports a duplicate name", async () => {
    expect(await status(saveTemplate("sample-alumni", TEMPLATE, {}, form(VALID)))).toBe("/o/sample-alumni/templates?saved=updated");
    expect(db.writes[0].filters).toEqual([
      ["org_id", ORG_A],
      ["id", TEMPLATE],
    ]);
    db.writeError = { code: "23505", message: "duplicate" };
    const taken = await saveTemplate("sample-alumni", TEMPLATE, {}, form(VALID));
    expect(taken.errors?.name).toBe('A template named "Dues reminder" already exists.');
  });

  it("says when the template is gone and rejects a malformed id", async () => {
    db.noRow = true;
    expect((await saveTemplate("sample-alumni", TEMPLATE, {}, form(VALID))).message).toBe("That template no longer exists.");
    expect((await saveTemplate("sample-alumni", "not-a-uuid", {}, form(VALID))).message).toBe("That template no longer exists.");
  });

  it("never returns database details", async () => {
    db.writeError = { code: "XX000", message: "relation membership.secret does not exist" };
    const result = await saveTemplate("sample-alumni", null, {}, form(VALID));
    expect(result.message).toBe("We could not save the template. Please try again.");
  });
});

describe("sendTemplateToMember", () => {
  beforeEach(() => orgs.bySlug.set("sample-alumni", org("owner")));

  it("calls queue_template_email with the template and member only (no address from the request)", async () => {
    const result = await sendTemplateToMember("sample-alumni", TEMPLATE, {}, form({ memberId: MEMBER, to_email: "anyone@example.com" }));
    expect(result.ok).toBe(true);
    expect(result.outboxId).toBe("outbox-id");
    expect(db.rpcs).toEqual([{ fn: "queue_template_email", args: { p_template: TEMPLATE, p_member: MEMBER } }]);
    expect(db.writes).toEqual([]);
  });

  it("asks for a member when none or a malformed id is sent", async () => {
    expect((await sendTemplateToMember("sample-alumni", TEMPLATE, {}, form({}))).message).toBe("Choose a member to send the email to.");
    expect((await sendTemplateToMember("sample-alumni", TEMPLATE, {}, form({ memberId: "1 or 1=1" }))).ok).toBe(false);
    expect(db.rpcs).toEqual([]);
  });

  it("explains a member of another org and hides other errors", async () => {
    db.rpcError = { code: "P0002", message: "member not found in this organization" };
    expect((await sendTemplateToMember("sample-alumni", TEMPLATE, {}, form({ memberId: MEMBER }))).message).toBe(
      "That member is not in this organization.",
    );
    db.rpcError = { code: "XX000", message: "internal detail" };
    expect((await sendTemplateToMember("sample-alumni", TEMPLATE, {}, form({ memberId: MEMBER }))).message).toBe(
      "We could not queue the email. Please try again.",
    );
  });
});

describe("deleteTemplate", () => {
  it("deletes within the org and returns to the list", async () => {
    orgs.bySlug.set("sample-alumni", org("owner"));
    expect(await status(deleteTemplate("sample-alumni", TEMPLATE))).toBe("/o/sample-alumni/templates?saved=deleted");
    expect(db.writes[0]).toMatchObject({ table: "email_templates", op: "delete", filters: [["org_id", ORG_A], ["id", TEMPLATE]] });
  });
});
