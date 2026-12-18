import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Level, PublicOrg } from "@/lib/levels";
import type { JoinFormState } from "./actions";

/*
 * MEM-SEC: the public join form is rate-limited per network. The 11th submit in a minute from one
 * address is refused with a clear message and nothing is read or saved for it. The real
 * src/lib/rate-limit.ts runs against a fake hit_rate_limit() that counts like the database.
 */

const ORG_A = "a0000000-0000-4000-8000-000000000001";
const LEVEL = "c0000000-0000-4000-8000-000000000011";

const req = vi.hoisted(() => ({ ip: "203.0.113.7" }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-nf-client-connection-ip": req.ip }) }));
vi.mock("@/lib/env", () => ({ getRateLimitSecret: () => "test-secret-not-real" }));

const loads = vi.hoisted(() => ({ count: 0 }));
vi.mock("@/lib/levels", () => ({
  getPublicJoinData: vi.fn(async () => {
    loads.count++;
    const org: PublicOrg = { id: ORG_A, slug: "sample-alumni", name: "Sample Alumni Association", membership_year: "calendar" };
    const level: Level = {
      id: LEVEL,
      org_id: ORG_A,
      name: "Regular",
      description: null,
      dues_centavos: 120000,
      period: "year",
      approval: "review",
      max_members: null,
      active: true,
      sort_order: 1,
    };
    return { org, levels: [level] };
  }),
}));
vi.mock("@/lib/applications", () => ({ getJoinFormFields: vi.fn(async () => []) }));

const db = vi.hoisted(() => ({ counts: new Map<string, number>(), inserts: 0 }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    async rpc(_name: string, args: { action: string; client_key: string }) {
      const key = `${args.action}:${args.client_key}`;
      const hits = (db.counts.get(key) ?? 0) + 1;
      db.counts.set(key, hits);
      return { data: hits <= 10, error: null };
    },
    from() {
      return {
        async insert() {
          db.inserts++;
          return { error: null };
        },
      };
    },
  })),
}));

const { submitApplication } = await import("./actions");

const EDITING: JoinFormState = { status: "editing" };

function validForm(): FormData {
  const formData = new FormData();
  formData.set("name", "Juana Dela Prueba");
  formData.set("email", "juana.prueba@example.com");
  formData.set("levelId", LEVEL);
  formData.set("consent", "on");
  return formData;
}

beforeEach(() => {
  db.counts.clear();
  db.inserts = 0;
  loads.count = 0;
  req.ip = "203.0.113.7";
});

describe("join form rate limit", () => {
  it("refuses the 11th submit in a minute from one address and saves nothing for it", async () => {
    for (let i = 0; i < 10; i++) {
      const state = await submitApplication("sample-alumni", EDITING, validForm());
      expect(state.status).toBe("submitted");
    }
    expect(db.inserts).toBe(10);

    const refused = await submitApplication("sample-alumni", EDITING, validForm());
    expect(refused.status).toBe("editing");
    expect(refused.status === "editing" && refused.message).toBe(
      "Too many attempts from your network. Wait a minute, then try again.",
    );
    // What was typed is kept, so the visitor can submit again after a minute.
    expect(refused.status === "editing" && refused.values?.name).toBe("Juana Dela Prueba");
    expect(db.inserts).toBe(10);
    expect(loads.count).toBe(10);
  });

  it("does not block another address", async () => {
    for (let i = 0; i < 11; i++) await submitApplication("sample-alumni", EDITING, validForm());
    req.ip = "198.51.100.20";
    expect((await submitApplication("sample-alumni", EDITING, validForm())).status).toBe("submitted");
  });
});
