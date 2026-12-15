import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { isPublicRoute } from "@/lib/routes";

/*
 * Security tests for the renewal job route (MEM-07-3). The route is reachable without signing in,
 * so these call it the way an outsider would: no secret, a wrong or almost-right secret, other
 * auth schemes, a fake date in production, a junk body. Supabase is a fake that records calls.
 * The secret below is a test placeholder, not a real one.
 */

const SECRET = "test-only-renewals-job-secret-0123456789abcdef";

const db = vi.hoisted(() => ({
  configured: true,
  calls: [] as { fn: string; args: Record<string, unknown> }[],
  data: null as unknown,
  error: null as { code: string; message: string } | null,
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() =>
    db.configured
      ? {
          async rpc(fn: string, args: Record<string, unknown>) {
            db.calls.push({ fn, args });
            return { data: db.data, error: db.error };
          },
        }
      : null,
  ),
}));

const { POST } = await import("./route");

const TOTALS = {
  run_on: "2026-12-15",
  organizations: 3,
  failed_organizations: 0,
  invoices_created: 2,
  reminders_queued: 4,
  moved_to_grace: 1,
  lapsed: 1,
  failures: 0,
};

function call(headers: Record<string, string> = {}, body?: string) {
  return POST(
    new NextRequest("http://localhost:3001/api/jobs/renewals", {
      method: "POST",
      headers: body === undefined ? headers : { "content-type": "application/json", ...headers },
      body,
    }),
  );
}

const authorized = { authorization: `Bearer ${SECRET}` };

beforeEach(() => {
  vi.stubEnv("RENEWALS_JOB_SECRET", SECRET);
  vi.stubEnv("NODE_ENV", "test");
  db.configured = true;
  db.calls = [];
  db.data = TOTALS;
  db.error = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/jobs/renewals: the secret", () => {
  const refused: [string, Record<string, string>][] = [
    ["no Authorization header", {}],
    ["an empty Bearer token", { authorization: "Bearer " }],
    ["a wrong secret", { authorization: "Bearer wrong-secret-wrong-secret-wrong-secret-00" }],
    ["the secret minus its last character", { authorization: `Bearer ${SECRET.slice(0, -1)}` }],
    ["the secret plus one character", { authorization: `Bearer ${SECRET}x` }],
    ["the secret in another case", { authorization: `Bearer ${SECRET.toUpperCase()}` }],
    ["another scheme", { authorization: `Basic ${Buffer.from(`job:${SECRET}`).toString("base64")}` }],
    ["the raw secret without a scheme", { authorization: SECRET }],
    ["the secret in another header", { "x-job-secret": SECRET }],
    ["two tokens", { authorization: `Bearer ${SECRET} ${SECRET}` }],
  ];

  it.each(refused)("returns 401 without details for %s and never runs the job", async (_label, headers) => {
    const response = await call(headers, JSON.stringify({ run_on: "2026-12-15" }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(db.calls).toEqual([]);
  });

  it("refuses everyone when the server has no secret, or one that is too short", async () => {
    vi.stubEnv("RENEWALS_JOB_SECRET", "");
    let response = await call({ authorization: "Bearer " });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });

    vi.stubEnv("RENEWALS_JOB_SECRET", "short");
    response = await call({ authorization: "Bearer short" });
    expect(response.status).toBe(401);
    expect(db.calls).toEqual([]);
  });

  it("is not redirected to /login by the proxy (the route answers 401 itself); other /api paths still need sign-in", () => {
    expect(isPublicRoute("/api/jobs/renewals")).toBe(true);
    expect(isPublicRoute("/api/other")).toBe(false);
    expect(isPublicRoute("/api/jobsx")).toBe(false);
  });

  it("runs the job with the right secret and returns the totals only", async () => {
    const response = await call(authorized);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, ...TOTALS });
    expect(db.calls).toEqual([{ fn: "run_renewals", args: {} }]);
  });
});

describe("POST /api/jobs/renewals: input", () => {
  it("passes a fake run date outside production (end-to-end tests)", async () => {
    const response = await call(authorized, JSON.stringify({ run_on: "2028-02-29" }));
    expect(response.status).toBe(200);
    expect(db.calls).toEqual([{ fn: "run_renewals", args: { run_on: "2028-02-29" } }]);
  });

  it("refuses a run date in production: the database always uses today in Manila", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const response = await call(authorized, JSON.stringify({ run_on: "2030-01-01" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
    expect(db.calls).toEqual([]);

    const today = await call(authorized);
    expect(today.status).toBe(200);
    expect(db.calls).toEqual([{ fn: "run_renewals", args: {} }]);
  });

  it.each([
    ["not JSON", "run_on=2026-12-15"],
    ["an impossible date", JSON.stringify({ run_on: "2027-02-29" })],
    ["a date with a time", JSON.stringify({ run_on: "2026-12-15T00:00:00Z" })],
    ["SQL in the date", JSON.stringify({ run_on: "2026-12-15'; drop table x; --" })],
    ["an unknown field", JSON.stringify({ run_on: "2026-12-15", org_id: "a0000000-0000-4000-8000-000000000001" })],
    ["an array", JSON.stringify(["2026-12-15"])],
    ["a body over 1 KB", JSON.stringify({ run_on: "2026-12-15", pad: "x".repeat(2000) })],
  ])("returns 400 without details for %s", async (_label, body) => {
    const response = await call(authorized, body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
    expect(db.calls).toEqual([]);
  });
});

describe("POST /api/jobs/renewals: errors never leak", () => {
  it("returns 500 job_failed and logs only the error code when the database call fails", async () => {
    db.data = null;
    db.error = { code: "XX000", message: "relation membership.secret_internals does not exist" };
    const response = await call(authorized);
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ error: "job_failed" });
    expect(text).not.toContain("secret_internals");
    expect(console.error).toHaveBeenCalledWith("renewals job: run_renewals failed", "XX000");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret_internals");
  });

  it("returns 500 when the service role key is not configured", async () => {
    db.configured = false;
    const response = await call(authorized);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "job_failed" });
  });

  it("returns 500 on an unexpected result shape", async () => {
    db.data = { members: [{ email: "someone@example.com" }] };
    const response = await call(authorized);
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("someone@example.com");
  });

  it("logs failed members and orgs as a warning and still answers 200 (the others were processed)", async () => {
    db.data = { ...TOTALS, failures: 2, failed_organizations: 1 };
    const response = await call(authorized);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, failures: 2, failed_organizations: 1 });
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("2 member(s) and 1 org(s) failed"));
  });
});
