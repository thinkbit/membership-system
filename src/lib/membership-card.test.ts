import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PortalMembership } from "@/lib/member-portal";

/*
 * Card and verify loaders (MEM-08-2). Supabase and the member portal loader are fakes: these tests
 * check that the public lookup sends only validated input and passes on only name, level and
 * standing, and that cards are built (or replaced by a message) from the member's own rows.
 */

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <T>(fn: T) => fn,
}));

const db = vi.hoisted(() => ({
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  rpcResult: { data: null as unknown, error: null as { code: string } | null },
  downloads: [] as string[],
  logo: null as Blob | null,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({
    async rpc(fn: string, args: Record<string, unknown>) {
      db.rpcs.push({ fn, args });
      return db.rpcResult;
    },
    storage: {
      from: () => ({
        async download(path: string) {
          db.downloads.push(path);
          return db.logo ? { data: db.logo, error: null } : { data: null, error: { message: "not found" } };
        },
      }),
    },
  })),
}));

const portal = vi.hoisted(() => ({ memberships: [] as PortalMembership[] }));
vi.mock("@/lib/member-portal", () => ({
  getMyPortalMemberships: vi.fn(async () => portal.memberships),
}));

const { getLogoDataUri, getMyCards, verifyMember, VerifyLoadError, VerifyRateLimitError } = await import("./membership-card");

/** A client key as the verify page sends it (hex SHA-256 of the visitor IP). */
const KEY = "a".repeat(64);

function membership(overrides: Partial<PortalMembership> & { status?: PortalMembership["summary"]["status"] } = {}): PortalMembership {
  const { status = "active", ...rest } = overrides;
  return {
    memberId: "e0000000-0000-4000-8000-000000000005",
    orgId: "a0000000-0000-4000-8000-000000000001",
    orgName: "Sample Alumni Association",
    orgSlug: "sample-alumni",
    orgLogoPath: "a0000000-0000-4000-8000-000000000001/logo.png",
    orgColor: "#0f766e",
    memberNo: "SAA-00001",
    fullName: "Ana Sample",
    joinedOn: "2026-01-15",
    directoryEnabled: false,
    summary: {
      status,
      statusLabel: "Active",
      levelName: "Regular",
      expiresOn: "2027-06-30",
      daysUntilExpiry: 200,
      expiryText: "200 days left",
      expiryTone: "ok",
      openDues: { totalCentavos: 0, count: 0, formatted: "₱0.00" },
    },
    ...rest,
  };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

beforeEach(() => {
  db.rpcs = [];
  db.rpcResult = { data: [], error: null };
  db.downloads = [];
  db.logo = new Blob([PNG]);
  portal.memberships = [];
});

describe("verifyMember", () => {
  it("returns only name, level and standing", async () => {
    db.rpcResult = {
      data: [{ full_name: "Ana Sample", level_name: "Regular", standing: "active", email: "ana@example.com" }],
      error: null,
    };
    expect(await verifyMember("sample-alumni", "SAA-00001", KEY)).toEqual({ name: "Ana Sample", levelName: "Regular", standing: "active" });
    expect(db.rpcs).toEqual([{ fn: "verify_member", args: { org_slug: "sample-alumni", member_number: "SAA-00001", client_key: KEY } }]);
  });

  it("returns null when no member is found", async () => {
    expect(await verifyMember("sample-alumni", "SAA-99999", KEY)).toBeNull();
  });

  it("does not query for malformed slugs or member numbers", async () => {
    for (const [slug, no] of [
      ["Sample Alumni", "SAA-1"],
      ["sample-alumni", "SAA 1"],
      ["sample-alumni", "%"],
      ["sample-alumni", "x".repeat(65)],
    ]) {
      expect(await verifyMember(slug, no, KEY)).toBeNull();
    }
    expect(db.rpcs).toHaveLength(0);
  });

  it("throws a load error when the lookup fails", async () => {
    db.rpcResult = { data: null, error: { code: "08006" } };
    await expect(verifyMember("sample-alumni", "SAA-00001", KEY)).rejects.toBeInstanceOf(VerifyLoadError);
  });

  // MEM-08-3: per-IP rate limit.
  it("throws a rate-limit error when the database refuses with VR001", async () => {
    db.rpcResult = { data: null, error: { code: "VR001" } };
    await expect(verifyMember("sample-alumni", "SAA-00001", KEY)).rejects.toBeInstanceOf(VerifyRateLimitError);
  });

  it("does not query without a well-formed client key", async () => {
    for (const key of ["", "203.0.113.7", "A".repeat(64), "a".repeat(63)]) {
      await expect(verifyMember("sample-alumni", "SAA-00001", key)).rejects.toBeInstanceOf(VerifyLoadError);
    }
    expect(db.rpcs).toHaveLength(0);
  });
});

describe("getLogoDataUri", () => {
  it("embeds a real image as a data URI", async () => {
    expect(await getLogoDataUri("org/logo.png")).toBe(`data:image/png;base64,${Buffer.from(PNG).toString("base64")}`);
  });

  it("returns null for no logo, a missing file or a file that is not an image", async () => {
    expect(await getLogoDataUri(null)).toBeNull();
    db.logo = new Blob(["<svg onload=alert(1)>"]);
    expect(await getLogoDataUri("org/logo.png")).toBeNull();
    db.logo = null;
    expect(await getLogoDataUri("org/logo.png")).toBeNull();
  });
});

describe("getMyCards", () => {
  it("builds a branded card with a QR code for an active member", async () => {
    portal.memberships = [membership()];
    const [card] = await getMyCards("https://membership.example.com");
    expect(card.availability).toEqual({ kind: "card" });
    expect(card.svg).toContain(">Sample Alumni Association<");
    expect(card.svg).toContain(">Ana Sample<");
    expect(card.svg).toContain('href="data:image/png;base64,');
    expect(db.downloads).toEqual(["a0000000-0000-4000-8000-000000000001/logo.png"]);
  });

  it("shows a pending-payment member a message instead of a card", async () => {
    portal.memberships = [membership({ status: "pending_payment", memberNo: null })];
    const [card] = await getMyCards("https://membership.example.com");
    expect(card.svg).toBeNull();
    expect(card.availability).toMatchObject({ kind: "message", reason: "pending_payment" });
    expect(db.downloads).toHaveLength(0);
  });

  it("downloads each org logo once and still makes a card without a logo", async () => {
    portal.memberships = [membership(), membership({ memberId: "e0000000-0000-4000-8000-000000000006", memberNo: "SAA-00002" })];
    db.logo = null;
    const cards = await getMyCards("https://membership.example.com");
    expect(cards.every((c) => c.svg && !c.svg.includes("<image"))).toBe(true);
    expect(db.downloads).toHaveLength(1);
  });

  it("returns no cards when no membership is linked", async () => {
    expect(await getMyCards("https://membership.example.com")).toEqual([]);
  });
});
