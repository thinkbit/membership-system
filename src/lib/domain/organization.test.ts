import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  isOrgLimitError,
  isSlugTakenError,
  MAX_ORGS_PER_USER,
  orgNameSchema,
  parseCreateOrganization,
  RESERVED_SLUGS,
  slugify,
  slugSchema,
} from "./organization";

describe("slugSchema", () => {
  it("accepts valid slugs", () => {
    for (const ok of ["abc", "ateneo-alumni", "club-2026", "a1b", "x".repeat(63)]) {
      expect(slugSchema.safeParse(ok).success, ok).toBe(true);
    }
  });

  it("rejects slugs shorter than 3 characters", () => {
    for (const bad of ["", "a", "ab"]) {
      const r = slugSchema.safeParse(bad);
      expect(r.success, bad).toBe(false);
      if (!r.success) expect(r.error.issues[0].message).toMatch(/at least 3/);
    }
  });

  it("rejects spaces with a clear message", () => {
    const r = slugSchema.safeParse("my club");
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.message)).toContain(
      "The web address cannot contain spaces. Use hyphens instead.",
    );
  });

  it("rejects capitals", () => {
    const r = slugSchema.safeParse("MyClub");
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.message)).toContain("Use lowercase letters only in the web address.");
  });

  it("rejects bad hyphens and symbols", () => {
    for (const bad of ["-club", "club-", "my--club", "my_club", "club!", "clüb"]) {
      expect(slugSchema.safeParse(bad).success, bad).toBe(false);
    }
  });

  it("rejects too-long and reserved slugs", () => {
    expect(slugSchema.safeParse("x".repeat(64)).success).toBe(false);
    for (const reserved of ["new", "admin", "api", "login"]) {
      expect(slugSchema.safeParse(reserved).success, reserved).toBe(false);
    }
  });
});

describe("orgNameSchema", () => {
  it("trims and collapses whitespace", () => {
    expect(orgNameSchema.parse("  Sample   Rotary  Club ")).toBe("Sample Rotary Club");
  });

  it("rejects empty or whitespace-only names", () => {
    for (const bad of ["", "   "]) expect(orgNameSchema.safeParse(bad).success, bad).toBe(false);
  });

  it("rejects names over 200 characters", () => {
    expect(orgNameSchema.safeParse("a".repeat(200)).success).toBe(true);
    expect(orgNameSchema.safeParse("a".repeat(201)).success).toBe(false);
  });
});

describe("parseCreateOrganization", () => {
  it("returns normalized data when valid", () => {
    expect(parseCreateOrganization({ name: " Sample Club ", slug: "sample-club" })).toEqual({
      ok: true,
      data: { name: "Sample Club", slug: "sample-club" },
    });
  });

  it("returns one message per invalid field", () => {
    const r = parseCreateOrganization({ name: "", slug: "A b" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.errors.name).toBe("Enter the organization name.");
      expect(r.errors.slug).toBeTruthy();
    }
  });

  it("handles missing fields", () => {
    expect(parseCreateOrganization({}).ok).toBe(false);
  });
});

describe("slugify", () => {
  it("builds a valid slug from a name", () => {
    expect(slugify("Ateneo Alumni 2005!")).toBe("ateneo-alumni-2005");
    expect(slugify("  Café  Society ")).toBe("cafe-society");
    expect(slugSchema.safeParse(slugify("Sample Club")).success).toBe(true);
  });

  it("caps the length without a trailing hyphen", () => {
    const s = slugify(`${"a".repeat(62)} b`);
    expect(s.length).toBeLessThanOrEqual(63);
    expect(s.endsWith("-")).toBe(false);
  });
});

describe("isSlugTakenError", () => {
  it("detects unique violations only", () => {
    expect(isSlugTakenError({ code: "23505" })).toBe(true);
    expect(isSlugTakenError({ code: "42501" })).toBe(false);
    expect(isSlugTakenError(null)).toBe(false);
  });
});

describe("isOrgLimitError", () => {
  it("detects the per-user org cap (program_limit_exceeded) only", () => {
    expect(isOrgLimitError({ code: "54000" })).toBe(true);
    expect(isOrgLimitError({ code: "23505" })).toBe(false);
    expect(isOrgLimitError(null)).toBe(false);
  });

  it("matches the cap in create_organization()", () => {
    const sql = readFileSync(
      new URL("../../../supabase/migrations/20261209010000_limit_orgs_per_user.sql", import.meta.url),
      "utf8",
    );
    const match = sql.match(/v_max_orgs constant integer := (\d+);/);
    expect(match?.[1]).toBe(String(MAX_ORGS_PER_USER));
  });
});

// MEM-01-3: the database rejects the same reserved URL names, so a crafted create_organization()
// call cannot take "/o/new" or "/o/admin".
describe("reserved slugs", () => {
  it("rejects every reserved slug with the reserved message", () => {
    for (const reserved of RESERVED_SLUGS) {
      const r = slugSchema.safeParse(reserved);
      expect(r.success, reserved).toBe(false);
      if (!r.success) expect(r.error.issues.map((i) => i.message)).toContain("This web address is reserved. Choose another one.");
    }
  });

  it("accepts slugs that only contain a reserved word", () => {
    for (const ok of ["new-club", "admin-team", "apply-now", "www-club"]) {
      expect(slugSchema.safeParse(ok).success, ok).toBe(true);
    }
  });

  it("matches the list in the organizations_guard_slug trigger", () => {
    const sql = readFileSync(
      new URL("../../../supabase/migrations/20261215154152_org_onboarding_security.sql", import.meta.url),
      "utf8",
    );
    const list = sql.match(/new\.slug = any \(array\[([^\]]+)\]/)?.[1] ?? "";
    const inSql = [...list.matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]).sort();
    expect(inSql).toEqual([...RESERVED_SLUGS].sort());
  });
});

describe("crafted create-organization input", () => {
  it("rejects non-string values instead of coercing them", () => {
    expect(parseCreateOrganization({ name: ["Club"], slug: "sample-club" }).ok).toBe(false);
    expect(parseCreateOrganization({ name: "Club", slug: 12345 }).ok).toBe(false);
    expect(parseCreateOrganization({ name: null, slug: null }).ok).toBe(false);
  });

  it("rejects slugs with path or URL characters", () => {
    for (const bad of ["../admin", "club/admin", "club?x=1", "club#top", "club%20x", "club.ph"]) {
      expect(parseCreateOrganization({ name: "Club", slug: bad }).ok, bad).toBe(false);
    }
  });
});
