import { beforeEach, describe, expect, it, vi } from "vitest";

import { directoryFieldOptions } from "@/lib/domain/member-directory";

/*
 * MEM-08-5: saving the member's own directory choices. The action is a public POST endpoint, so
 * these tests send what a crafted request could: another member's id, unknown or hidden field
 * keys, and a signed-out caller. Every write is recorded.
 */

const USER_ID = "b0000000-0000-4000-8000-000000000005";
const MEMBER = "e0000000-0000-4000-8000-000000000005";
const OTHER_MEMBER = "e0000000-0000-4000-8000-000000000006";
const COURSE = "d0000000-0000-4000-8000-000000000011";
const SHIRT = "d0000000-0000-4000-8000-000000000012";

const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT;${url}`), { url });
  }),
}));
vi.mock("next/navigation", () => nav);
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

const session = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => {
    if (!session.signedIn) nav.redirect("/login");
    return { id: "b0000000-0000-4000-8000-000000000005", email: "ana@example.com", name: "Ana", avatarUrl: null, role: "member" };
  }),
}));

const settings = vi.hoisted(() => ({ fail: false }));
vi.mock("@/lib/member-directory", () => ({
  getMyDirectorySettings: vi.fn(async (id: string) => {
    if (settings.fail) throw new Error("db down");
    if (id !== "e0000000-0000-4000-8000-000000000005") return null;
    return {
      membership: { memberId: id, orgSlug: "sample-alumni" },
      optIn: false,
      fields: [],
      options: directoryFieldOptions([
        { id: "d0000000-0000-4000-8000-000000000011", label: "Course / Degree", fieldType: "text", showInDirectory: true },
        { id: "d0000000-0000-4000-8000-000000000012", label: "Shirt size", fieldType: "choice", showInDirectory: false },
      ]),
    };
  }),
}));

type Update = { table: string; values: Record<string, unknown>; filters: [string, unknown][] };
const db = vi.hoisted(() => ({ updates: [] as Update[], updateError: null as { code: string } | null }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from(table: string) {
      const update: Update = { table, values: {}, filters: [] };
      const builder = {
        update(values: Record<string, unknown>) {
          update.values = values;
          return builder;
        },
        eq(column: string, value: unknown) {
          update.filters.push([column, value]);
          return builder;
        },
        select: () => builder,
        async maybeSingle() {
          db.updates.push(update);
          return db.updateError ? { data: null, error: db.updateError } : { data: { id: MEMBER }, error: null };
        },
      };
      return builder;
    },
  })),
}));

const { saveDirectorySettings } = await import("./actions");

function form(entries: [string, string][]) {
  const fd = new FormData();
  for (const [k, v] of entries) fd.append(k, v);
  return fd;
}

beforeEach(() => {
  session.signedIn = true;
  settings.fail = false;
  db.updates = [];
  db.updateError = null;
  cache.revalidatePath.mockClear();
});

describe("saveDirectorySettings", () => {
  it("opts in with the chosen fields, on the caller's own row only", async () => {
    const state = await saveDirectorySettings(
      MEMBER,
      {},
      form([
        ["opt_in", "on"],
        ["fields", "email"],
        ["fields", "level"],
        ["fields", `custom:${COURSE}`],
      ]),
    );
    expect(state).toEqual({ saved: true, values: { optIn: true, fields: ["level", "email", `custom:${COURSE}`] } });
    expect(db.updates).toEqual([
      {
        table: "members",
        values: { directory_opt_in: true, directory_fields: ["level", "email", `custom:${COURSE}`] },
        filters: [
          ["id", MEMBER],
          ["profile_id", USER_ID],
        ],
      },
    ]);
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/memberships/${MEMBER}`, "layout");
  });

  it("opts out when the checkbox is not sent", async () => {
    await saveDirectorySettings(MEMBER, {}, form([["fields", "level"]]));
    expect(db.updates[0].values).toEqual({ directory_opt_in: false, directory_fields: ["level"] });
  });

  it("ignores extra form fields that try to change other columns", async () => {
    await saveDirectorySettings(
      MEMBER,
      {},
      form([
        ["opt_in", "on"],
        ["status", "active"],
        ["profile_id", "b0000000-0000-4000-8000-000000000009"],
        ["directory_fields", "email"],
      ]),
    );
    expect(db.updates[0].values).toEqual({ directory_opt_in: true, directory_fields: [] });
  });

  it.each([
    ["an unknown key", "password"],
    ["a custom field the org does not show", `custom:${SHIRT}`],
    ["a malformed custom key", "custom:../../x"],
  ])("refuses %s without writing", async (_label, field) => {
    const state = await saveDirectorySettings(MEMBER, {}, form([["opt_in", "on"], ["fields", field]]));
    expect(state.message).toMatch(/not available/);
    expect(db.updates).toEqual([]);
  });

  it("refuses another member's id and a malformed id without writing", async () => {
    expect((await saveDirectorySettings(OTHER_MEMBER, {}, form([["opt_in", "on"]]))).message).toMatch(/not linked/);
    expect((await saveDirectorySettings("../x", {}, form([["opt_in", "on"]]))).message).toMatch(/could not save/);
    expect(db.updates).toEqual([]);
  });

  it("sends signed-out callers to sign in", async () => {
    session.signedIn = false;
    await expect(saveDirectorySettings(MEMBER, {}, form([["opt_in", "on"]]))).rejects.toThrow("NEXT_REDIRECT;/login");
    expect(db.updates).toEqual([]);
  });

  it("shows a generic message when loading or saving fails", async () => {
    db.updateError = { code: "42501" };
    expect(await saveDirectorySettings(MEMBER, {}, form([["opt_in", "on"]]))).toEqual({
      message: "We could not save your directory settings. Please try again.",
    });
    settings.fail = true;
    expect((await saveDirectorySettings(MEMBER, {}, form([["opt_in", "on"]]))).message).toMatch(/could not save/);
  });
});
