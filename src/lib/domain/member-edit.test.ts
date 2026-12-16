import { describe, expect, it } from "vitest";

import {
  canEditMemberDetails,
  canEditMemberStatus,
  canExportMembers,
  canImportMembers,
  parseMemberDetails,
  parseMemberStatusChange,
} from "./member-edit";

const LEVEL = "c0000000-0000-4000-8000-000000000011";

describe("who may edit", () => {
  it.each([
    ["owner", true, true, true, true],
    ["admin", true, true, true, true],
    ["treasurer", false, true, false, true],
    ["member", false, false, false, false],
    ["platform_admin", false, false, false, false],
    [null, false, false, false, false],
  ])("%s: details %s, status %s, import %s, export %s", (access, details, status, imp, exp) => {
    expect(canEditMemberDetails(access)).toBe(details);
    expect(canEditMemberStatus(access)).toBe(status);
    expect(canImportMembers(access)).toBe(imp);
    expect(canExportMembers(access)).toBe(exp);
  });
});

describe("parseMemberDetails", () => {
  it("trims values and turns an empty batch into null", () => {
    expect(parseMemberDetails({ full_name: "  Juana   Sample ", email: " juana@example.com ", level_id: LEVEL, batch: " " })).toEqual({
      ok: true,
      data: { full_name: "Juana Sample", email: "juana@example.com", level_id: LEVEL, batch: null },
    });
  });

  it("reports each bad field", () => {
    const result = parseMemberDetails({ full_name: "", email: "nope", level_id: "x", batch: "y".repeat(51) });
    expect(result.ok).toBe(false);
    expect(!result.ok && Object.keys(result.errors).sort()).toEqual(["batch", "email", "full_name", "level_id"]);
  });

  it("treats non-string values as empty", () => {
    expect(parseMemberDetails({ full_name: 42, email: null, level_id: LEVEL, batch: undefined }).ok).toBe(false);
  });
});

describe("parseMemberStatusChange", () => {
  const base = { reason: "", joined_on: "2026-01-01", expires_on: "2026-12-31" };

  it("allows a lifecycle step with a reason", () => {
    expect(parseMemberStatusChange({ ...base, status: "suspended", reason: "Code of conduct" }, "active")).toEqual({
      ok: true,
      data: { status: "suspended", reason: "Code of conduct", joined_on: "2026-01-01", expires_on: "2026-12-31" },
    });
  });

  it("refuses a status change the lifecycle does not allow", () => {
    const result = parseMemberStatusChange({ ...base, status: "grace", reason: "x" }, "suspended");
    expect(result).toEqual({ ok: false, errors: { status: "A member who is suspended cannot be moved to grace period." } });
  });

  it("refuses leaving a final status", () => {
    expect(parseMemberStatusChange({ ...base, status: "active", reason: "x" }, "archived").ok).toBe(false);
  });

  it("needs a reason when the status changes", () => {
    const result = parseMemberStatusChange({ ...base, status: "suspended", reason: "   " }, "active");
    expect(!result.ok && result.errors.reason).toBeTruthy();
  });

  it("changes dates alone without a reason", () => {
    expect(parseMemberStatusChange({ status: "active", reason: "", joined_on: "", expires_on: "2027-01-01" }, "active")).toEqual({
      ok: true,
      data: { status: "active", reason: null, joined_on: null, expires_on: "2027-01-01" },
    });
  });

  it("refuses bad dates, an expiry before joining and unknown statuses", () => {
    expect(parseMemberStatusChange({ ...base, status: "active", joined_on: "2026-13-01" }, "active").ok).toBe(false);
    const order = parseMemberStatusChange({ ...base, status: "active", joined_on: "2026-05-01", expires_on: "2026-01-01" }, "active");
    expect(!order.ok && order.errors.expires_on).toBeTruthy();
    expect(parseMemberStatusChange({ ...base, status: "deleted" }, "active").ok).toBe(false);
  });

  it("refuses a reason over 500 characters", () => {
    expect(parseMemberStatusChange({ ...base, status: "suspended", reason: "x".repeat(501) }, "active").ok).toBe(false);
  });
});
