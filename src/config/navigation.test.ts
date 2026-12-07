import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { ADMIN_NAV, MEMBER_NAV, MODULE_KEYS, PUBLIC_PAGES, findNavItem } from "./navigation";

const APP_DIR = path.join(__dirname, "..", "app");
const allItems = [...MEMBER_NAV, ...ADMIN_NAV, ...Object.values(PUBLIC_PAGES)];

/** Every page.tsx under src/app (recursive). */
function pageFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return pageFiles(full);
    return entry === "page.tsx" ? [full] : [];
  });
}

describe("navigation config", () => {
  it("maps every item to a real module key (MEM-01..MEM-10)", () => {
    for (const item of allItems) {
      expect(MODULE_KEYS, item.title).toContain(item.taskKey);
      for (const key of item.related ?? []) expect(MODULE_KEYS, `${item.title} related`).toContain(key);
    }
  });

  it("has a page for every sidebar item", () => {
    for (const item of [...MEMBER_NAV, ...ADMIN_NAV]) {
      const routeFile = item.href === "/" ? "(app)/page.tsx" : `(app)${item.href}/page.tsx`;
      expect(existsSync(path.join(APP_DIR, routeFile)), item.href).toBe(true);
    }
  });

  it("has a nav or public entry for every placeholder page (no orphan routes)", () => {
    for (const file of pageFiles(APP_DIR)) {
      const placeholderPath = readFileSync(file, "utf8").match(/<PlaceholderPage path="([^"]+)"/)?.[1];
      if (!placeholderPath) continue;
      expect(findNavItem(placeholderPath) ?? PUBLIC_PAGES[placeholderPath], file).toBeDefined();
    }
  });
});
