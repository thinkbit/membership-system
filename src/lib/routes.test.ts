import { describe, expect, it } from "vitest";

import { isAdminRoute, isPublicRoute, safeNextPath } from "./routes";

describe("isPublicRoute", () => {
  it("keeps login, auth and the public pages open", () => {
    for (const path of ["/login", "/auth/callback", "/apply", "/directory", "/verify/MEM-2026-0001"]) {
      expect(isPublicRoute(path), path).toBe(true);
    }
  });

  it("protects everything else, including look-alike prefixes", () => {
    for (const path of ["/", "/profile", "/admin", "/verifyx", "/applying"]) {
      expect(isPublicRoute(path), path).toBe(false);
    }
  });

  it("opens only the org landing page /o/<slug>", () => {
    for (const path of ["/o/sample-alumni", "/o/sample-alumni/"]) {
      expect(isPublicRoute(path), path).toBe(true);
    }
    for (const path of [
      "/o",
      "/o/",
      "/o/new",
      "/o/new/",
      "/o/sample-alumni/settings",
      "/o/sample-alumni/setup",
      "/o/sample-alumni/dashboard",
      "/o/sample-alumni/levels/new",
      "/other/sample-alumni",
    ]) {
      expect(isPublicRoute(path), path).toBe(false);
    }
  });
});

describe("isPublicRoute: join page (MEM-04)", () => {
  it("opens /o/<slug>/join to signed-out visitors", () => {
    expect(isPublicRoute("/o/sample-alumni/join")).toBe(true);
    expect(isPublicRoute("/o/sample-alumni/join/")).toBe(true);
  });

  it("keeps every other org page signed-in only", () => {
    for (const path of ["/o", "/o/sample-alumni/levels", "/o/sample-alumni/join/x", "/o//join", "/o/a/b/join", "/o/sample-alumni/joined"]) {
      expect(isPublicRoute(path), path).toBe(false);
    }
  });
});

describe("isAdminRoute", () => {
  it("matches /admin and its sub-paths only", () => {
    expect(isAdminRoute("/admin")).toBe(true);
    expect(isAdminRoute("/admin/members")).toBe(true);
    expect(isAdminRoute("/administrator")).toBe(false);
    expect(isAdminRoute("/profile")).toBe(false);
  });
});

describe("safeNextPath", () => {
  it("keeps same-origin paths", () => {
    expect(safeNextPath("/admin/members?page=2")).toBe("/admin/members?page=2");
  });

  it("rejects open-redirect attempts", () => {
    expect(safeNextPath("https://evil.example")).toBe("/");
    expect(safeNextPath("//evil.example")).toBe("/");
    expect(safeNextPath("/\\evil.example")).toBe("/");
    expect(safeNextPath(null)).toBe("/");
  });
});
