import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * MEM-01-3 security tests for createOrganization (wizard step 1). It is a public POST endpoint:
 * a signed-out caller is sent to /login before anything happens, every value is validated with zod
 * on the server before the database is called, and database errors become plain messages.
 * Supabase, the session and Next's navigation helpers are fakes that record every call.
 */

const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string): never => {
    throw Object.assign(new Error(`NEXT_REDIRECT;${url}`), { url });
  }),
}));
vi.mock("next/navigation", () => nav);

const session = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/auth/session", () => ({
  requireUser: vi.fn(async () => {
    if (!session.signedIn) nav.redirect("/login");
    return { id: "b1", email: "founder@example.com", name: "Founder", avatarUrl: null, role: "member" };
  }),
}));

type DbError = { code: string; message: string; details?: string };
const db = vi.hoisted(() => ({
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  clients: 0,
  error: null as DbError | null,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => {
    db.clients += 1;
    return {
      async rpc(fn: string, args: Record<string, unknown>) {
        db.rpcs.push({ fn, args });
        return { data: db.error ? null : "new-org-id", error: db.error };
      },
    };
  }),
}));

const { createOrganization } = await import("./actions");

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

async function outcome(call: () => Promise<unknown>): Promise<{ url?: string; state?: unknown }> {
  try {
    return { state: await call() };
  } catch (error) {
    const e = error as { url?: string };
    if (e.url) return { url: e.url };
    throw error;
  }
}

beforeEach(() => {
  session.signedIn = true;
  db.rpcs = [];
  db.clients = 0;
  db.error = null;
});

describe("createOrganization", () => {
  it("creates the org with normalized values and continues to wizard step 2", async () => {
    const result = await outcome(() => createOrganization({}, form({ name: "  Sample   Club ", slug: "sample-club" })));
    expect(result.url).toBe("/o/sample-club/setup?step=2");
    expect(db.rpcs).toEqual([{ fn: "create_organization", args: { org_slug: "sample-club", org_name: "Sample Club" } }]);
  });

  it("sends a signed-out caller to /login and creates nothing", async () => {
    session.signedIn = false;
    const result = await outcome(() => createOrganization({}, form({ name: "Sample Club", slug: "sample-club" })));
    expect(result.url).toBe("/login");
    expect(db.clients).toBe(0);
    expect(db.rpcs).toEqual([]);
  });

  it.each([
    ["an empty name", { name: "  ", slug: "sample-club" }, "name"],
    ["a name over 200 characters", { name: "a".repeat(201), slug: "sample-club" }, "name"],
    ["a slug with capitals", { name: "Club", slug: "Sample-Club" }, "slug"],
    ["a slug with a path", { name: "Club", slug: "../admin" }, "slug"],
    ["a reserved slug", { name: "Club", slug: "new" }, "slug"],
    ["a slug that is too short", { name: "Club", slug: "ab" }, "slug"],
    ["a missing slug", { name: "Club" }, "slug"],
  ])("rejects %s on the server and calls nothing", async (_label, values, field) => {
    const { state } = await outcome(() => createOrganization({}, form(values)));
    expect((state as { errors: Record<string, string> }).errors[field]).toBeTruthy();
    expect(db.rpcs).toEqual([]);
  });

  it("says a taken web address is taken, without naming the org that has it", async () => {
    db.error = {
      code: "23505",
      message: 'duplicate key value violates unique constraint "organizations_slug_key"',
      details: "Key (slug)=(sample-cycling) already exists.",
    };
    const { state } = await outcome(() => createOrganization({}, form({ name: "My Cycling", slug: "sample-cycling" })));
    const text = JSON.stringify(state);
    expect((state as { errors: { slug: string } }).errors.slug).toBe("This web address is already taken. Choose another one.");
    expect(text).not.toMatch(/duplicate key|constraint|Key \(slug\)|Sample Cycling Club/);
  });

  it("shows the per-user limit message for the limit error", async () => {
    db.error = { code: "54000", message: "organization limit reached: you can create up to 5 organizations" };
    const { state } = await outcome(() => createOrganization({}, form({ name: "Sixth Club", slug: "sixth-club" })));
    expect((state as { message: string }).message).toBe("You have reached the limit of 5 organizations per account.");
  });

  it("shows a plain message for any other database error", async () => {
    db.error = { code: "XX000", message: "internal error in membership.create_organization at line 7" };
    const { state } = await outcome(() => createOrganization({}, form({ name: "Sample Club", slug: "sample-club" })));
    expect((state as { message: string }).message).toBe("We could not create the organization. Please try again.");
    expect(JSON.stringify(state)).not.toMatch(/internal error|membership\.|line 7/);
  });
});
