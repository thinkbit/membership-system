import { describe, expect, it } from "vitest";

import {
  buildDashboardSummary,
  daysUntilExpiry,
  describeExpiry,
  expiryTone,
  initials,
  isUuid,
  memberPhotoPath,
  openDuesTotal,
  parseProfile,
  PHOTO_MAX_BYTES,
  validatePhotoFile,
} from "./member-portal";

const ORG = "a0000000-0000-4000-8000-000000000001";
const MEMBER = "e0000000-0000-4000-8000-000000000005";

describe("openDuesTotal", () => {
  it("adds up only open invoices", () => {
    expect(
      openDuesTotal([
        { amount_centavos: 125050, status: "open" },
        { amount_centavos: 50000, status: "open" },
        { amount_centavos: 99999, status: "paid" },
        { amount_centavos: 10000, status: "waived" },
        { amount_centavos: 20000, status: "void" },
      ]),
    ).toEqual({ totalCentavos: 175050, count: 2 });
  });

  it("is zero with no invoices or none open", () => {
    expect(openDuesTotal([])).toEqual({ totalCentavos: 0, count: 0 });
    expect(openDuesTotal([{ amount_centavos: 5000, status: "paid" }])).toEqual({ totalCentavos: 0, count: 0 });
  });

  it("counts a free (0 centavos) open invoice without changing the total", () => {
    expect(openDuesTotal([{ amount_centavos: 0, status: "open" }])).toEqual({ totalCentavos: 0, count: 1 });
  });

  it("stays exact in centavos (no floating point drift)", () => {
    const invoices = Array.from({ length: 10 }, () => ({ amount_centavos: 10, status: "open" }));
    expect(openDuesTotal(invoices).totalCentavos).toBe(100);
  });

  it("rejects amounts that are not whole non-negative centavos", () => {
    expect(() => openDuesTotal([{ amount_centavos: 10.5, status: "open" }])).toThrow(RangeError);
    expect(() => openDuesTotal([{ amount_centavos: -100, status: "open" }])).toThrow(RangeError);
  });
});

describe("daysUntilExpiry", () => {
  it("counts whole calendar days ahead", () => {
    expect(daysUntilExpiry("2026-12-20", "2026-12-10")).toBe(10);
    expect(daysUntilExpiry("2027-01-01", "2026-12-31")).toBe(1);
  });

  it("is 0 on the expiry day and negative after it", () => {
    expect(daysUntilExpiry("2026-12-10", "2026-12-10")).toBe(0);
    expect(daysUntilExpiry("2026-12-07", "2026-12-10")).toBe(-3);
  });

  it("handles leap years and year ends", () => {
    expect(daysUntilExpiry("2028-03-01", "2028-02-28")).toBe(2);
    expect(daysUntilExpiry("2027-12-10", "2026-12-10")).toBe(365);
  });

  it("is null when there is no end date", () => {
    expect(daysUntilExpiry(null, "2026-12-10")).toBeNull();
    expect(daysUntilExpiry(undefined, "2026-12-10")).toBeNull();
  });

  it("accepts a timestamp and uses its date part", () => {
    expect(daysUntilExpiry("2026-12-15T00:00:00+08:00", "2026-12-10")).toBe(5);
  });

  it("rejects invalid dates", () => {
    expect(() => daysUntilExpiry("2026-13-01", "2026-12-10")).toThrow(RangeError);
    expect(() => daysUntilExpiry("soon", "2026-12-10")).toThrow(RangeError);
  });
});

describe("describeExpiry / expiryTone", () => {
  it("describes the countdown", () => {
    expect(describeExpiry(null)).toBe("No end date");
    expect(describeExpiry(0)).toBe("Expires today");
    expect(describeExpiry(1)).toBe("1 day left");
    expect(describeExpiry(45)).toBe("45 days left");
    expect(describeExpiry(-1)).toBe("Expired yesterday");
    expect(describeExpiry(-12)).toBe("Expired 12 days ago");
  });

  it("flags expiring soon within 30 days and expired after the end date", () => {
    expect(expiryTone(null)).toBe("none");
    expect(expiryTone(30)).toBe("ok");
    expect(expiryTone(29)).toBe("soon");
    expect(expiryTone(0)).toBe("soon");
    expect(expiryTone(-1)).toBe("expired");
  });
});

describe("buildDashboardSummary", () => {
  // 2026-12-10 01:00 in Manila is still 2026-12-09 in UTC.
  const now = new Date("2026-12-09T17:00:00Z");

  it("shows status, level, expiry countdown and open dues in pesos with 2 decimals", () => {
    const summary = buildDashboardSummary({
      member: { status: "active", expires_on: "2027-01-09" },
      levelName: "Regular",
      invoices: [
        { amount_centavos: 125050, status: "open" },
        { amount_centavos: 50000, status: "open" },
        { amount_centavos: 150000, status: "paid" },
      ],
      now,
    });
    expect(summary).toEqual({
      status: "active",
      statusLabel: "Active",
      levelName: "Regular",
      expiresOn: "2027-01-09",
      daysUntilExpiry: 30,
      expiryText: "30 days left",
      expiryTone: "ok",
      openDues: { totalCentavos: 175050, count: 2, formatted: "₱1,750.50" },
    });
  });

  it("uses the Manila date for today, not the UTC date", () => {
    const summary = buildDashboardSummary({
      member: { status: "active", expires_on: "2026-12-10" },
      levelName: "Regular",
      invoices: [],
      now,
    });
    expect(summary.daysUntilExpiry).toBe(0);
    expect(summary.expiryText).toBe("Expires today");
  });

  it("shows ₱0.00 when nothing is owed, and handles lifetime and missing levels", () => {
    const summary = buildDashboardSummary({
      member: { status: "grace", expires_on: null },
      levelName: null,
      invoices: [],
      now,
    });
    expect(summary.openDues.formatted).toBe("₱0.00");
    expect(summary.levelName).toBe("No level");
    expect(summary.statusLabel).toBe("Grace period");
    expect(summary.daysUntilExpiry).toBeNull();
    expect(summary.expiryText).toBe("No end date");
  });

  it("reports an expired membership", () => {
    const summary = buildDashboardSummary({
      member: { status: "lapsed", expires_on: "2026-11-30" },
      levelName: "Regular",
      invoices: [{ amount_centavos: 100000, status: "open" }],
      now,
    });
    expect(summary.daysUntilExpiry).toBe(-10);
    expect(summary.expiryTone).toBe("expired");
    expect(summary.openDues.formatted).toBe("₱1,000.00");
  });
});

describe("parseProfile", () => {
  it("accepts a name and Philippine phone formats", () => {
    for (const phone of ["0917 123 4567", "+63 917 123 4567", "(02) 8123-4567", "09171234567"]) {
      const result = parseProfile({ display_name: "Ana Sample", phone });
      expect(result.ok, phone).toBe(true);
    }
  });

  it("trims the name and stores an empty phone as null", () => {
    expect(parseProfile({ display_name: "  Ana Sample  ", phone: "   " })).toEqual({
      ok: true,
      data: { display_name: "Ana Sample", phone: null },
    });
  });

  it("collapses repeated spaces in the phone", () => {
    const result = parseProfile({ display_name: "Ana", phone: " +63  917   123 4567 " });
    expect(result).toEqual({ ok: true, data: { display_name: "Ana", phone: "+63 917 123 4567" } });
  });

  it("rejects a phone like 'abc'", () => {
    expect(parseProfile({ display_name: "Ana", phone: "abc" })).toEqual({
      ok: false,
      errors: { phone: "Enter a phone number such as 0917 123 4567 or +63 917 123 4567." },
    });
  });

  it("rejects phones that are too short, too long or mostly punctuation", () => {
    for (const phone of ["12345", "1234567890123456", "(((---)))", "0917-123-4567 ext 2", "+63+917"]) {
      expect(parseProfile({ display_name: "Ana", phone }).ok, phone).toBe(false);
    }
  });

  it("requires a name of at most 100 characters without control characters", () => {
    expect(parseProfile({ display_name: "   ", phone: "" })).toEqual({
      ok: false,
      errors: { display_name: "Enter your name." },
    });
    expect(parseProfile({ display_name: "a".repeat(101), phone: "" }).ok).toBe(false);
    expect(parseProfile({ display_name: "a".repeat(100), phone: "" }).ok).toBe(true);
    expect(parseProfile({ display_name: "Ana\u0000", phone: "" }).ok).toBe(false);
  });

  it("rejects missing or non-string fields", () => {
    expect(parseProfile({}).ok).toBe(false);
    expect(parseProfile({ display_name: 42, phone: ["0917"] }).ok).toBe(false);
    expect(parseProfile(null).ok).toBe(false);
  });
});

describe("validatePhotoFile", () => {
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const gif = new TextEncoder().encode("GIF89a....");

  it("accepts JPG and PNG by their bytes", () => {
    expect(validatePhotoFile({ size: jpg.length }, jpg)).toBeNull();
    expect(validatePhotoFile({ size: png.length }, png)).toBeNull();
  });

  it("rejects other types, empty files and files over 2 MB", () => {
    expect(validatePhotoFile({ size: gif.length }, gif)).toBe("Upload a JPG, PNG or WebP image.");
    expect(validatePhotoFile({ size: 0 }, new Uint8Array())).toBe("Choose a photo to upload.");
    expect(validatePhotoFile({ size: PHOTO_MAX_BYTES + 1 }, jpg)).toBe("The photo must be 2 MB or smaller.");
  });
});

describe("memberPhotoPath / isUuid / initials", () => {
  it("builds <org_id>/<member_id>/<file>", () => {
    expect(memberPhotoPath(ORG, MEMBER, "f00d", "image/png")).toBe(`${ORG}/${MEMBER}/f00d.png`);
    expect(memberPhotoPath(ORG, MEMBER, "f00d", "image/jpeg")).toBe(`${ORG}/${MEMBER}/f00d.jpg`);
  });

  it("refuses ids that could change the folder", () => {
    expect(() => memberPhotoPath("../x", MEMBER, "f", "image/png")).toThrow(RangeError);
    expect(() => memberPhotoPath(ORG, MEMBER, "a/b", "image/png")).toThrow(RangeError);
  });

  it("checks uuids", () => {
    expect(isUuid(MEMBER)).toBe(true);
    expect(isUuid("123")).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });

  it("makes initials", () => {
    expect(initials("Ana Sample")).toBe("AS");
    expect(initials("ana maria de la cruz")).toBe("AC");
    expect(initials("ana.sample@example.com")).toBe("AS");
    expect(initials("")).toBe("?");
  });
});
