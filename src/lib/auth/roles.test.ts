import { describe, expect, it } from "vitest";

import { DEFAULT_ROLE, hasRole, isRole, normalizeRole } from "./roles";

describe("isRole / normalizeRole", () => {
  it("accepts only known roles", () => {
    expect(isRole("admin")).toBe(true);
    expect(isRole("member")).toBe(true);
    expect(isRole("superuser")).toBe(false);
    expect(isRole(null)).toBe(false);
  });

  it("falls back to the default role when no user_roles row exists", () => {
    expect(normalizeRole(undefined)).toBe(DEFAULT_ROLE);
    expect(normalizeRole("bogus")).toBe(DEFAULT_ROLE);
    expect(normalizeRole("admin")).toBe("admin");
  });
});

describe("hasRole", () => {
  it("lets admins through every check", () => {
    expect(hasRole("admin", "admin")).toBe(true);
    expect(hasRole("admin", "member")).toBe(true);
  });

  it("blocks non-admins from admin-only checks", () => {
    expect(hasRole("member", "admin")).toBe(false);
    expect(hasRole("member", ["member"])).toBe(true);
  });

  it("denies a missing role", () => {
    expect(hasRole(null, "member")).toBe(false);
  });
});
