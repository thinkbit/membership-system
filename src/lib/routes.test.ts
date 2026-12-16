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

describe("isPublicRoute: member verify page (MEM-08)", () => {
  it("opens /o/<slug>/verify/<member no> to signed-out visitors", () => {
    expect(isPublicRoute("/o/sample-alumni/verify/SAA-00001")).toBe(true);
    expect(isPublicRoute("/o/sample-alumni/verify/SAA-00001/")).toBe(true);
  });

  it("does not open other paths under /verify or other org pages", () => {
    for (const path of [
      "/o/sample-alumni/verify",
      "/o/sample-alumni/verify/",
      "/o/sample-alumni/verify/SAA-00001/edit",
      "/o/sample-alumni/members/SAA-00001",
      "/o//verify/SAA-00001",
      "/o/a/b/verify/SAA-00001",
    ]) {
      expect(isPublicRoute(path), path).toBe(false);
    }
  });
});

describe("isPublicRoute: member directory (MEM-08-5)", () => {
  it("opens a club's public directory to signed-out visitors", () => {
    expect(isPublicRoute("/o/sample-alumni/directory")).toBe(true);
    expect(isPublicRoute("/o/sample-alumni/directory/")).toBe(true);
    expect(isPublicRoute("/directory")).toBe(true);
  });

  it("keeps the members-only directory and its settings behind sign-in", () => {
    for (const path of [
      "/memberships/e0000000-0000-4000-8000-000000000001/directory",
      "/memberships/e0000000-0000-4000-8000-000000000001/directory/settings",
      "/o/sample-alumni/directory/settings",
      "/o/sample-alumni/settings",
      "/o//directory",
      "/o/a/b/directory",
    ]) {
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

  // MEM-02-3 fix: URL parsers drop tabs and newlines, so "/\t/evil.example" became "//evil.example".
  it("rejects paths with control characters that browsers strip into //host", () => {
    for (const next of ["/\t/evil.example", "/\n/evil.example", "/\r\n/evil.example", "/\u0000/evil.example", "/\u007f"]) {
      expect(safeNextPath(next), JSON.stringify(next)).toBe("/");
    }
  });

  it("keeps encoded slashes on this site", () => {
    expect(safeNextPath("/%2F/evil.example")).toBe("/%2F/evil.example");
    expect(safeNextPath("/o/sample-alumni/settings#top")).toBe("/o/sample-alumni/settings#top");
  });

  it("uses the given fallback", () => {
    expect(safeNextPath("https://evil.example", "/profile")).toBe("/profile");
  });
});
