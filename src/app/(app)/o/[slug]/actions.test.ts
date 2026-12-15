import { beforeEach, describe, expect, it, vi } from "vitest";

import type { OrgAccess, OrgSummary } from "@/lib/orgs";

/*
 * MEM-01-3 security tests for the organization settings actions (branding, membership year,
 * officer invites). Server actions are public POST endpoints, so these tests send what a crafted
 * request could: bad values, extra fields (settings.plan), wrong file types and oversized files.
 * The role checks (403 for treasurer, member, platform admin, outsider) are in officer-access.test.ts.
 * Supabase, the session and Next's navigation helpers are fakes that record every write.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const ORG_B = "a0000000-0000-4000-8000-000000000002";
const SLUG = "sample-alumni";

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
vi.mock("@/lib/env", () => ({ getAllowedEmailDomain: () => "example.com" }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => ({ id: "b1", email: "owner@example.com", name: "Owner", avatarUrl: null, role: "member" })),
}));

const current = vi.hoisted(() => ({ access: "owner" as string }));
vi.mock("@/lib/orgs", () => ({
  getOrganizationBySlug: vi.fn(async (slug: string) =>
    slug === "sample-alumni"
      ? ({
          id: "a0000000-0000-4000-8000-000000000001",
          slug,
          name: "Sample Alumni Association",
          logoPath: null,
          primaryColor: "#1d4ed8",
          settings: { membership_year: "calendar", grace_days: 30, directory_enabled: false, plan: "free" },
          access: current.access,
        } as OrgSummary)
      : null,
  ),
}));

type DbError = { code: string; message: string; details?: string; hint?: string };

const db = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  updates: [] as Record<string, unknown>[],
  uploads: [] as { path: string; contentType?: string }[],
  removed: [] as string[],
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  audits: [] as Record<string, unknown>[],
  updateError: null as DbError | null,
  rpcError: null as DbError | null,
}));

function fakeClient() {
  return {
    from(table: string) {
      if (table !== "organizations") throw new Error(`unexpected table ${table}`);
      let update: Record<string, unknown> | null = null;
      const builder = {
        select: () => builder,
        eq: () => builder,
        update(values: Record<string, unknown>) {
          update = values;
          return builder;
        },
        async maybeSingle() {
          if (!update) return { data: { ...db.row }, error: null };
          if (db.updateError) return { data: null, error: db.updateError };
          db.updates.push(update);
          Object.assign(db.row, update);
          return { data: { ...db.row }, error: null };
        },
      };
      return builder;
    },
    storage: {
      from: () => ({
        async upload(path: string, _bytes: Uint8Array, options: { contentType?: string }) {
          db.uploads.push({ path, contentType: options.contentType });
          return { data: { path }, error: null };
        },
        async remove(paths: string[]) {
          db.removed.push(...paths);
          return { data: [], error: null };
        },
      }),
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      if (fn === "log_audit") {
        db.audits.push(args);
        return { data: "audit-id", error: null };
      }
      if (db.rpcError) return { data: null, error: db.rpcError };
      db.rpcs.push({ fn, args });
      return { data: "invite-id", error: null };
    },
  };
}
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => fakeClient()) }));

const { inviteOfficer, saveBranding, saveMembershipYear } = await import("./actions");

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function form(values: Record<string, string | File>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

function file(bytes: number[] | Uint8Array, name: string, type: string) {
  return new File([Uint8Array.from(bytes)], name, { type });
}

async function outcome(call: () => Promise<unknown>): Promise<{ status?: number; url?: string; state?: unknown }> {
  try {
    return { state: await call() };
  } catch (error) {
    const e = error as { status?: number; url?: string };
    if (e.status || e.url) return { status: e.status, url: e.url };
    throw error;
  }
}

/** Nothing written anywhere: no row update, no upload, no delete, no RPC, no audit entry. */
function expectNoChange() {
  expect(db.updates).toEqual([]);
  expect(db.uploads).toEqual([]);
  expect(db.removed).toEqual([]);
  expect(db.rpcs).toEqual([]);
  expect(db.audits).toEqual([]);
}

/** Text a user sees must never carry SQL, stack traces or another org's data. */
function expectSafeText(state: unknown) {
  const text = JSON.stringify(state);
  expect(text).not.toMatch(/select |insert |update |violates|constraint|relation|sqlstate|stack|at Object\.|membership\./i);
  expect(text).not.toContain("Sample Cycling");
  expect(text).not.toContain(ORG_B);
}

beforeEach(() => {
  current.access = "owner";
  db.row = {
    id: ORG_A,
    name: "Sample Alumni Association",
    primary_color: "#1d4ed8",
    logo_path: null,
    settings: { membership_year: "calendar", grace_days: 30, directory_enabled: false, plan: "free" },
  };
  db.updates = [];
  db.uploads = [];
  db.removed = [];
  db.rpcs = [];
  db.audits = [];
  db.updateError = null;
  db.rpcError = null;
});

describe("saveMembershipYear", () => {
  it("saves a valid year and grace period, keeping plan and the other settings", async () => {
    const result = await outcome(() =>
      saveMembershipYear(SLUG, "settings", {}, form({ membership_year: "anniversary", grace_days: "0" })),
    );
    expect(result.url).toBe(`/o/${SLUG}/settings?saved=year`);
    expect(db.updates).toEqual([
      { settings: { membership_year: "anniversary", grace_days: 0, directory_enabled: false, plan: "free" } },
    ]);
  });

  it("ignores a crafted plan field: settings.plan cannot be changed through the action", async () => {
    await outcome(() =>
      saveMembershipYear(
        SLUG,
        "settings",
        {},
        form({ membership_year: "calendar", grace_days: "365", plan: "enterprise", "settings[plan]": "pro", directory_enabled: "on" }),
      ),
    );
    expect(db.updates).toHaveLength(1);
    expect(db.updates[0]).toEqual({
      settings: { membership_year: "calendar", grace_days: 365, directory_enabled: false, plan: "free" },
    });
  });

  it.each([
    ["grace days over 365", { membership_year: "calendar", grace_days: "366" }, "grace_days"],
    ["negative grace days", { membership_year: "calendar", grace_days: "-1" }, "grace_days"],
    ["fractional grace days", { membership_year: "calendar", grace_days: "2.5" }, "grace_days"],
    ["an unknown year", { membership_year: "fiscal", grace_days: "30" }, "membership_year"],
    ["a missing year", { grace_days: "30" }, "membership_year"],
  ])("rejects %s with a field error and no change", async (_label, values, field) => {
    const { state } = await outcome(() => saveMembershipYear(SLUG, "settings", {}, form(values)));
    expect((state as { errors: Record<string, string> }).errors[field]).toBeTruthy();
    expectNoChange();
  });

  it("shows a plain message, never the database error", async () => {
    db.updateError = {
      code: "23514",
      message: 'new row for relation "organizations" violates check constraint "organizations_settings_grace_days"',
      details: "Failing row contains (a0000000-..., sample-cycling, Sample Cycling Club, ...)",
    };
    const { state } = await outcome(() =>
      saveMembershipYear(SLUG, "settings", {}, form({ membership_year: "calendar", grace_days: "30" })),
    );
    expect((state as { message: string }).message).toBe("We could not save your changes. Please try again.");
    expectSafeText(state);
  });
});

describe("saveBranding", () => {
  it("saves a valid name and colour (stored lowercase)", async () => {
    const result = await outcome(() =>
      saveBranding(SLUG, "settings", {}, form({ name: "  Sample   Alumni  ", primary_color: "#ABCDEF" })),
    );
    expect(result.url).toBe(`/o/${SLUG}/settings?saved=branding`);
    expect(db.updates).toEqual([{ name: "Sample Alumni", primary_color: "#abcdef" }]);
  });

  it.each([
    ["a colour that is not #RRGGBB", { primary_color: "red" }, "primary_color"],
    ["a CSS injection in the colour", { primary_color: "#000;background:url(x)" }, "primary_color"],
    ["a blank name", { name: "   ", primary_color: "" }, "name"],
    ["a name over 200 characters", { name: "a".repeat(201), primary_color: "" }, "name"],
  ])("rejects %s with a field error and no change", async (_label, values, field) => {
    const { state } = await outcome(() => saveBranding(SLUG, "settings", {}, form(values)));
    expect((state as { errors: Record<string, string> }).errors[field]).toBeTruthy();
    expectNoChange();
  });

  it("never writes fields outside name, colour and logo (no slug, plan or settings)", async () => {
    await outcome(() =>
      saveBranding(
        SLUG,
        "settings",
        {},
        form({ name: "Sample Alumni", primary_color: "", slug: "renamed", settings: '{"plan":"pro"}', logo_path: `${ORG_B}/x.png` }),
      ),
    );
    expect(db.updates).toEqual([{ name: "Sample Alumni", primary_color: null }]);
  });

  it("uploads a PNG logo to the org's own folder with the sniffed type", async () => {
    await outcome(() =>
      saveBranding(SLUG, "wizard", {}, form({ primary_color: "", logo: file([...PNG, 0, 0], "logo.svg", "image/svg+xml") })),
    );
    expect(db.uploads).toHaveLength(1);
    expect(db.uploads[0].path).toMatch(new RegExp(`^${ORG_A}/[0-9a-f-]{36}\\.png$`));
    expect(db.uploads[0].contentType).toBe("image/png");
  });

  it.each([
    ["an SVG", file([...new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")], "logo.png", "image/png"), "Upload a JPG, PNG or WebP image."],
    ["a GIF", file([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0], "logo.gif", "image/gif"), "Upload a JPG, PNG or WebP image."],
    ["a PDF named .png", file([0x25, 0x50, 0x44, 0x46, 0x2d], "logo.png", "image/png"), "Upload a JPG, PNG or WebP image."],
    ["a PNG over 2 MB", (() => {
      const bytes = new Uint8Array(2 * 1024 * 1024 + 1);
      bytes.set(PNG);
      return file(bytes, "big.png", "image/png");
    })(), "The logo must be 2 MB or smaller."],
  ])("rejects %s on the server with a clear message and uploads nothing", async (_label, logo, message) => {
    const { state } = await outcome(() => saveBranding(SLUG, "settings", {}, form({ name: "Sample Alumni", primary_color: "", logo })));
    expect((state as { errors: { logo: string } }).errors.logo).toBe(message);
    expectNoChange();
  });

  it("accepts a PNG of exactly 2 MB", async () => {
    const bytes = new Uint8Array(2 * 1024 * 1024);
    bytes.set(PNG);
    await outcome(() => saveBranding(SLUG, "settings", {}, form({ name: "Sample Alumni", primary_color: "", logo: file(bytes, "ok.png", "image/png") })));
    expect(db.uploads).toHaveLength(1);
  });

  it("deletes the replaced logo when it is in the org's own folder", async () => {
    db.row.logo_path = `${ORG_A}/old.png`;
    await outcome(() => saveBranding(SLUG, "settings", {}, form({ name: "Sample Alumni", primary_color: "", remove_logo: "on" })));
    expect(db.updates).toEqual([{ name: "Sample Alumni", primary_color: null, logo_path: null }]);
    expect(db.removed).toEqual([`${ORG_A}/old.png`]);
  });

  // Fix (MEM-01-3): a logo_path pointing at another org's folder must never cause that file to be deleted.
  it("never deletes a previous logo outside the org's own folder", async () => {
    db.row.logo_path = `${ORG_B}/their-logo.png`;
    await outcome(() =>
      saveBranding(SLUG, "settings", {}, form({ name: "Sample Alumni", primary_color: "", logo: file([...PNG, 0], "new.png", "image/png") })),
    );
    expect(db.uploads).toHaveLength(1);
    expect(db.removed).toEqual([]);
  });

  it("removes the new upload and shows a plain message when the row update fails", async () => {
    db.updateError = { code: "42501", message: "permission denied for table organizations", hint: "Sample Cycling Club" };
    const { state } = await outcome(() =>
      saveBranding(SLUG, "settings", {}, form({ name: "Sample Alumni", primary_color: "", logo: file([...PNG, 0], "new.png", "image/png") })),
    );
    expect((state as { message: string }).message).toBe("We could not save your changes. Please try again.");
    expect(db.removed).toEqual([db.uploads[0].path]);
    expectSafeText(state);
  });
});

describe("inviteOfficer", () => {
  it("invites a valid company email as treasurer", async () => {
    const { state } = await outcome(() => inviteOfficer(SLUG, {}, form({ email: " New.Treasurer@Example.com ", role: "treasurer" })));
    expect(state).toMatchObject({ invitedEmail: "new.treasurer@example.com" });
    expect(db.rpcs).toEqual([
      { fn: "invite_officer", args: { org: ORG_A, invitee_email: "new.treasurer@example.com", invitee_role: "treasurer" } },
    ]);
  });

  it.each([
    ["a malformed email", { email: "not-an-email", role: "admin" }, "email"],
    ["an empty email", { email: "", role: "admin" }, "email"],
    ["an email over 254 characters", { email: `${"a".repeat(250)}@example.com`, role: "admin" }, "email"],
    ["an email outside the allowed domain", { email: "someone@elsewhere.test", role: "admin" }, "email"],
    ["the owner role (not offered)", { email: "a@example.com", role: "owner" }, "role"],
    ["an unknown role", { email: "a@example.com", role: "superuser" }, "role"],
  ])("rejects %s with a field error and no change", async (_label, values, field) => {
    const { state } = await outcome(() => inviteOfficer(SLUG, {}, form(values)));
    expect((state as { errors: Record<string, string> }).errors[field]).toBeTruthy();
    expectNoChange();
  });

  it("uses an org id from the server, never one sent by the client", async () => {
    await outcome(() => inviteOfficer(SLUG, {}, form({ email: "a@example.com", role: "admin", org: ORG_B, org_id: ORG_B })));
    expect(db.rpcs[0].args.org).toBe(ORG_A);
  });

  it("shows plain messages for database errors", async () => {
    db.rpcError = { code: "MI001", message: "already an officer of Sample Cycling Club" };
    const taken = (await outcome(() => inviteOfficer(SLUG, {}, form({ email: "a@example.com", role: "admin" })))).state;
    expect(taken).toMatchObject({ errors: { email: "This person is already an officer of the organization." } });
    expectSafeText(taken);

    db.rpcError = { code: "XX000", message: "internal error at membership.invite_officer line 12" };
    const failed = (await outcome(() => inviteOfficer(SLUG, {}, form({ email: "a@example.com", role: "admin" })))).state;
    expect(failed).toMatchObject({ message: "We could not send the invitation. Please try again." });
    expectSafeText(failed);
  });

  it.each(["treasurer", "member", "platform_admin"] as OrgAccess[])("answers 403 to a %s with no change", async (access) => {
    current.access = access;
    expect((await outcome(() => inviteOfficer(SLUG, {}, form({ email: "a@example.com", role: "admin" })))).status).toBe(403);
    expectNoChange();
  });
});
