import { beforeEach, describe, expect, it, vi } from "vitest";

/*
 * MEM-06-3: proof files are opened only through short-lived signed links, and the payments queue
 * signs only files in the org's own folder of the private payment-proofs bucket (a payment row
 * pointing at another org's file never gets a link). Supabase is a fake that records the calls.
 */

const ORG = "a0000000-0000-4000-8000-000000000001";
const OTHER_ORG = "a0000000-0000-4000-8000-000000000002";
const MEMBER = "e0000000-0000-4000-8000-000000000001";
const INVOICE = "d0000000-0000-4000-8000-000000000001";

const OWN_PROOF = `${ORG}/${MEMBER}/proof.png`;
const FOREIGN_PROOF = `${OTHER_ORG}/${MEMBER}/planted.png`;

const db = vi.hoisted(() => ({
  signed: [] as { bucket: string; paths: string[]; expiresIn: number }[],
  filters: [] as { table: string; column: string; value: unknown }[],
}));

const rows: Record<string, unknown[]> = {
  payments: [
    { id: "p1", invoice_id: INVOICE, amount_centavos: 50000, method: "gcash", reference_no: "GC-0001", proof_path: OWN_PROOF, created_at: "2026-12-10T01:00:00Z" },
    { id: "p2", invoice_id: INVOICE, amount_centavos: 50000, method: "bank", reference_no: "BANK-0002", proof_path: FOREIGN_PROOF, created_at: "2026-12-10T02:00:00Z" },
  ],
  invoices: [{ id: INVOICE, member_id: MEMBER, invoice_no: "INV-00001", amount_centavos: 50000, status: "open", period_start: "2027-01-01", period_end: "2027-12-31" }],
  members: [{ id: MEMBER, full_name: "Ana Sample", member_no: "SAA-00001", status: "active", joined_on: "2024-01-01", expires_on: "2026-12-31", level_id: "l1" }],
  membership_levels: [{ id: "l1", period: "year" }],
};

vi.mock("@/lib/auth/session", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    from(table: string) {
      const builder = {
        select: () => builder,
        eq: (column: string, value: unknown) => {
          db.filters.push({ table, column, value });
          return builder;
        },
        in: () => builder,
        order: () => builder,
        limit: () => builder,
        then: (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data: rows[table] ?? [], error: null }),
      };
      return builder;
    },
    storage: {
      from: (bucket: string) => ({
        async createSignedUrls(paths: string[], expiresIn: number) {
          db.signed.push({ bucket, paths, expiresIn });
          return { data: paths.map((path) => ({ path, signedUrl: `https://storage.example.com/sign/${path}?token=t`, error: null })), error: null };
        },
      }),
    },
  })),
}));

const { getPaymentQueue, PROOF_URL_SECONDS } = await import("./payments");

beforeEach(() => {
  db.signed = [];
  db.filters = [];
});

describe("getPaymentQueue proof links", () => {
  it("links expire within 10 minutes", () => {
    expect(PROOF_URL_SECONDS).toBeGreaterThan(0);
    expect(PROOF_URL_SECONDS).toBeLessThanOrEqual(600);
  });

  it("signs only the org's own proofs, in the private payment-proofs bucket, for a short time", async () => {
    const queue = await getPaymentQueue(ORG);
    expect(db.signed).toEqual([{ bucket: "payment-proofs", paths: [OWN_PROOF], expiresIn: PROOF_URL_SECONDS }]);
    expect(queue.find((p) => p.id === "p1")?.proof.url).toContain("token=");
    expect(queue.find((p) => p.id === "p2")?.proof.url).toBeNull();
  });

  it("reads payments, invoices and members of the org only", async () => {
    await getPaymentQueue(ORG);
    for (const table of ["payments", "invoices", "members", "membership_levels"]) {
      expect(db.filters).toContainEqual({ table, column: "org_id", value: ORG });
    }
  });
});
