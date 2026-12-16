import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgSummary } from "@/lib/orgs";

/*
 * MEM-08-5: turning the member directory on or off. Owners and admins only; everyone else gets
 * 403 before anything is read or written. Other settings keys are kept, and the change is
 * written to the audit log.
 */

const ORG_ID = "a0000000-0000-4000-8000-000000000001";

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
  requireUser: vi.fn(async () => ({ id: "u1", email: "owner@example.com", name: "Owner", avatarUrl: null, role: "member" })),
}));

const current = vi.hoisted(() => ({ access: "owner" as string | null }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string) =>
    current.access === null
      ? null
      : ({ id: "a0000000-0000-4000-8000-000000000001", slug, name: "Sample Alumni", access: current.access } as unknown as OrgSummary),
  ),
}));

const SETTINGS = { membership_year: "calendar", grace_days: 30, directory_enabled: false, plan: "free" };
const db = vi.hoisted(() => ({
  calls: [] as { op: string; table?: string; values?: unknown; args?: unknown }[],
  updateFails: false,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    rpc: vi.fn(async (name: string, args: unknown) => {
      db.calls.push({ op: "rpc", table: name, args });
      return { data: null, error: null };
    }),
    from(table: string) {
      let op = "select";
      let values: unknown;
      const builder = {
        select: () => builder,
        eq: () => builder,
        update(v: unknown) {
          op = "update";
          values = v;
          return builder;
        },
        async maybeSingle() {
          db.calls.push({ op, table, values });
          if (op === "select") return { data: { settings: SETTINGS }, error: null };
          return db.updateFails ? { data: null, error: null } : { data: { id: ORG_ID }, error: null };
        },
      };
      return builder;
    },
  })),
}));

const { saveDirectorySetting } = await import("./directory-actions");

function form(on: boolean, value = "on") {
  const fd = new FormData();
  if (on) fd.set("directory_enabled", value);
  return fd;
}

beforeEach(() => {
  current.access = "owner";
  db.calls = [];
  db.updateFails = false;
});

describe("saveDirectorySetting", () => {
  it.each(["owner", "admin"])("lets an %s turn it on, keeping the other settings, with an audit entry", async (access) => {
    current.access = access;
    await expect(saveDirectorySetting("sample-alumni", {}, form(true))).rejects.toThrow(
      "NEXT_REDIRECT;/o/sample-alumni/settings?saved=directory",
    );
    expect(db.calls).toEqual([
      { op: "select", table: "organizations", values: undefined },
      { op: "update", table: "organizations", values: { settings: { ...SETTINGS, directory_enabled: true } } },
      {
        op: "rpc",
        table: "log_audit",
        args: {
          org_id: ORG_ID,
          action: "organization.update_directory",
          target_table: "organizations",
          target_id: ORG_ID,
          before: { directory_enabled: false },
          after: { directory_enabled: true },
        },
      },
    ]);
  });

  it("turns it off when the checkbox is not sent", async () => {
    await expect(saveDirectorySetting("sample-alumni", {}, form(false))).rejects.toThrow("NEXT_REDIRECT");
    expect(db.calls[1].values).toEqual({ settings: { ...SETTINGS, directory_enabled: false } });
  });

  it.each(["treasurer", "member", "platform_admin", null])("answers %s with 403 before touching the database", async (access) => {
    current.access = access;
    await expect(saveDirectorySetting("sample-alumni", {}, form(true))).rejects.toThrow("NEXT_HTTP_ERROR_FALLBACK;403");
    expect(db.calls).toEqual([]);
  });

  it("refuses an unexpected value and reports a failed save", async () => {
    expect(await saveDirectorySetting("sample-alumni", {}, form(true, "yes please"))).toEqual({
      message: "We could not save your changes. Please try again.",
    });
    expect(db.calls).toEqual([]);
    db.updateFails = true;
    expect((await saveDirectorySetting("sample-alumni", {}, form(true))).message).toMatch(/could not save/);
  });
});
