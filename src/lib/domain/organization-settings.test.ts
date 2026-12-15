import { describe, expect, it } from "vitest";

import {
  canManageOrganization,
  isAlreadyOfficerError,
  isHexColor,
  isOwnLogoPath,
  LOGO_MAX_BYTES,
  parseBranding,
  parseInvite,
  parseMembershipYear,
  parseSetupStep,
  contrastRatio,
  MIN_TEXT_CONTRAST,
  readableTextColor,
  sniffImageType,
  validateLogoFile,
} from "./organization-settings";

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);

describe("canManageOrganization", () => {
  it("allows owners and admins only", () => {
    expect(canManageOrganization("owner")).toBe(true);
    expect(canManageOrganization("admin")).toBe(true);
    for (const access of ["treasurer", "member", "platform_admin", null, undefined]) {
      expect(canManageOrganization(access), String(access)).toBe(false);
    }
  });
});

describe("brand colour", () => {
  it("accepts 6-digit hex values and stores them lowercase", () => {
    const result = parseBranding({ primary_color: " #1D4ED8 " });
    expect(result).toEqual({ ok: true, data: { primary_color: "#1d4ed8" } });
  });

  it("treats an empty colour as 'no colour'", () => {
    expect(parseBranding({ primary_color: "" })).toEqual({ ok: true, data: { primary_color: null } });
  });

  it.each(["red", "#12345", "#1234567", "#12345g", "1d4ed8", "#fff", "rgb(0,0,0)"])("rejects %s", (value) => {
    const result = parseBranding({ primary_color: value });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.primary_color).toMatch(/6-digit hex/);
    expect(isHexColor(value)).toBe(false);
  });

  it("validates the name only when present", () => {
    expect(parseBranding({ name: "   ", primary_color: "" }).ok).toBe(false);
    expect(parseBranding({ name: "  Sample   Club ", primary_color: "" })).toEqual({
      ok: true,
      data: { name: "Sample Club", primary_color: null },
    });
  });

  it("picks readable text for light and dark colours", () => {
    expect(readableTextColor("#ffffff")).toBe("#111111");
    expect(readableTextColor("#fde047")).toBe("#111111");
    expect(readableTextColor("#000000")).toBe("#ffffff");
    expect(readableTextColor("#1d4ed8")).toBe("#ffffff");
    expect(readableTextColor("nonsense")).toBe("#111111");
  });
});

describe("logo file", () => {
  it("detects image types from their bytes", () => {
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(WEBP)).toBe("image/webp");
    expect(sniffImageType(Uint8Array.from([0x3c, 0x73, 0x76, 0x67]))).toBeNull(); // "<svg"
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });

  it("accepts a small image and rejects empty, oversized and non-image files", () => {
    expect(validateLogoFile({ size: PNG.length }, PNG)).toBeNull();
    expect(validateLogoFile({ size: 0 }, new Uint8Array())).toMatch(/empty/);
    expect(validateLogoFile({ size: LOGO_MAX_BYTES + 1 }, PNG)).toMatch(/2 MB/);
    expect(validateLogoFile({ size: 10 }, Uint8Array.from([1, 2, 3]))).toMatch(/JPG, PNG or WebP/);
  });
});

describe("isOwnLogoPath", () => {
  const ORG = "a0000000-0000-4000-8000-000000000001";
  it("accepts a file directly in the org's folder", () => {
    expect(isOwnLogoPath(ORG, `${ORG}/1b4e28ba-2fa1-4d2a-8c3d-0b1e2f3a4b5c.png`)).toBe(true);
  });

  it.each([
    "a0000000-0000-4000-8000-000000000002/logo.png",
    "logo.png",
    `${ORG}/`,
    `${ORG}/nested/logo.png`,
    `${ORG}/..`,
    `x${ORG}/logo.png`,
  ])("rejects %s", (path) => {
    expect(isOwnLogoPath(ORG, path)).toBe(false);
  });

  it("rejects everything for an empty org id", () => {
    expect(isOwnLogoPath("", "/logo.png")).toBe(false);
  });
});

describe("parseMembershipYear", () => {
  it("accepts a year type and whole grace days from 0 to 365", () => {
    expect(parseMembershipYear({ membership_year: "calendar", grace_days: "30" })).toEqual({
      ok: true,
      data: { membership_year: "calendar", grace_days: 30 },
    });
    expect(parseMembershipYear({ membership_year: "anniversary", grace_days: " 0 " })).toEqual({
      ok: true,
      data: { membership_year: "anniversary", grace_days: 0 },
    });
    expect(parseMembershipYear({ membership_year: "calendar", grace_days: "365" }).ok).toBe(true);
  });

  it.each(["", "-1", "1.5", "abc", "366", "1000", "1e2"])("rejects grace days %j", (value) => {
    const result = parseMembershipYear({ membership_year: "calendar", grace_days: value });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.grace_days).toBeTruthy();
  });

  it("accepts both membership year types", () => {
    for (const year of ["calendar", "anniversary"] as const) {
      expect(parseMembershipYear({ membership_year: year, grace_days: "15" })).toEqual({
        ok: true,
        data: { membership_year: year, grace_days: 15 },
      });
    }
  });

  it("rejects crafted values that are not form strings", () => {
    for (const input of [
      { membership_year: "calendar", grace_days: 30 },
      { membership_year: "calendar", grace_days: ["30"] },
      { membership_year: ["calendar"], grace_days: "30" },
      { membership_year: "Calendar", grace_days: "30" },
      {},
    ]) {
      expect(parseMembershipYear(input).ok, JSON.stringify(input)).toBe(false);
    }
  });

  it("only returns membership_year and grace_days (no plan or other settings)", () => {
    const result = parseMembershipYear({ membership_year: "calendar", grace_days: "30", plan: "pro", directory_enabled: true });
    expect(result).toEqual({ ok: true, data: { membership_year: "calendar", grace_days: 30 } });
  });

  it("rejects an unknown membership year", () => {
    const result = parseMembershipYear({ membership_year: "fiscal", grace_days: "30" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.membership_year).toBeTruthy();
  });
});

describe("parseInvite", () => {
  it("normalizes the email and accepts officer roles", () => {
    expect(parseInvite({ email: "  Tess.Treasurer@Example.com ", role: "treasurer" })).toEqual({
      ok: true,
      data: { email: "tess.treasurer@example.com", role: "treasurer" },
    });
    expect(parseInvite({ email: "a@example.com", role: "admin" }).ok).toBe(true);
  });

  it("rejects bad emails and roles (owner is not offered in the form)", () => {
    for (const email of ["", "nope", "a@b", "a b@example.com"]) {
      const result = parseInvite({ email, role: "admin" });
      expect(result.ok, email).toBe(false);
      if (!result.ok) expect(result.errors.email).toBeTruthy();
    }
    for (const role of ["owner", "member", "", "root"]) {
      const result = parseInvite({ email: "a@example.com", role });
      expect(result.ok, role).toBe(false);
      if (!result.ok) expect(result.errors.role).toBeTruthy();
    }
  });

  it("recognizes the already-an-officer database error", () => {
    expect(isAlreadyOfficerError({ code: "MI001" })).toBe(true);
    expect(isAlreadyOfficerError({ code: "42501" })).toBe(false);
    expect(isAlreadyOfficerError(null)).toBe(false);
  });
});

describe("parseSetupStep", () => {
  it("defaults to step 2 and only accepts 3 and 4", () => {
    expect(parseSetupStep(undefined)).toBe(2);
    expect(parseSetupStep("3")).toBe(3);
    expect(parseSetupStep(["4"])).toBe(4);
    expect(parseSetupStep("1")).toBe(2);
    expect(parseSetupStep("9")).toBe(2);
    expect(parseSetupStep("abc")).toBe(2);
  });
});

// MEM-08-4: text on any brand colour (org banner, membership card) meets WCAG AA 4.5:1.
describe("contrast", () => {
  it("computes WCAG contrast ratios", () => {
    expect(contrastRatio("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBe(1);
    expect(contrastRatio("#6b7280", "#ffffff")).toBeCloseTo(4.83, 2);
  });

  it("picks dark text for mid tones that white cannot reach 4.5:1 on", () => {
    expect(contrastRatio("#3b82f6", "#ffffff")).toBeLessThan(MIN_TEXT_CONTRAST);
    expect(readableTextColor("#3b82f6")).toBe("#111111");
    expect(readableTextColor("#e11d48")).toBe("#ffffff");
  });

  it("gives every brand colour text with at least 4.5:1 contrast", () => {
    let worst = 21;
    for (let r = 0; r < 256; r += 15) {
      for (let g = 0; g < 256; g += 15) {
        for (let b = 0; b < 256; b += 15) {
          const hex = `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
          worst = Math.min(worst, contrastRatio(hex, readableTextColor(hex)));
        }
      }
    }
    expect(worst).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  });
});
