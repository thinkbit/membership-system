import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, signIn } from "./helpers";

/*
 * MEM-UI "Done when": every page passes axe with no serious or critical issues at 375 px and
 * 1440 px, in light and dark mode, and uses the shared page layout (one h1, inside <main>).
 * The theme follows the device (the default "Same as device" choice), so emulating
 * prefers-color-scheme switches it without touching the stored choice.
 *
 * Needs the local stack and the fake seed data (`npm run db:reset`), like the other e2e specs.
 * Officer pages use a fresh @example.com owner and org per run; member pages use the seeded
 * alumni.member@example.com. Platform admin pages are covered by the role specs (no seeded
 * platform admin).
 */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING_IMPACTS = new Set(["serious", "critical"]);
const VIEWPORTS = [
  { name: "375px", width: 375, height: 812 },
  { name: "1440px", width: 1440, height: 900 },
] as const;
const SCHEMES = ["light", "dark"] as const;

const MEMBER_EMAIL = "alumni.member@example.com";
const ORG_SLUG = "sample-alumni";

async function checkPage(page: Page, testInfo: TestInfo, path: string) {
  for (const viewport of VIEWPORTS) {
    for (const scheme of SCHEMES) {
      const state = `${path} ${viewport.name} ${scheme}`;
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(path);
      await page.waitForLoadState("load");

      await expect(page.locator("html"), state).toHaveClass(scheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
      await expect(page.locator("main h1"), `${state}: one h1 inside main`).toHaveCount(1);
      if (viewport.width === 375) {
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${state}: no sideways page scroll`).toBeLessThanOrEqual(1);
      }

      const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
      const blocking = results.violations.filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ""));
      if (blocking.length > 0) {
        await testInfo.attach(`axe ${state}.json`, { body: JSON.stringify(blocking, null, 2), contentType: "application/json" });
      }
      expect
        .soft(
          blocking.map((v) => ({ rule: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target.join(" ")) })),
          `axe critical/serious issues on ${state}`,
        )
        .toEqual([]);
    }
  }
}

test.describe.configure({ timeout: 600_000 });

test("public and standalone pages", async ({ page }, testInfo) => {
  for (const path of [
    "/login",
    "/apply",
    "/directory",
    `/o/${ORG_SLUG}`,
    `/o/${ORG_SLUG}/join`,
    `/o/${ORG_SLUG}/directory`,
    "/verify/NOT-A-MEMBER",
    "/forbidden",
    "/this-page-does-not-exist",
  ]) {
    await checkPage(page, testInfo, path);
  }
});

test("member pages", async ({ page }, testInfo) => {
  const domains = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",").map((d) => d.trim().toLowerCase());
  test.skip(!domains.includes("example.com"), "The seeded member uses @example.com; allow that domain locally.");

  await signIn(page, MEMBER_EMAIL);
  const membershipHref = await page.locator('a[href^="/memberships/"]').first().getAttribute("href");
  expect(membershipHref).toMatch(/^\/memberships\/[0-9a-f-]{36}/);
  const membership = membershipHref!.match(/^\/memberships\/[0-9a-f-]{36}/)![0];

  for (const path of [
    "/",
    "/card",
    "/invoices",
    "/profile",
    membership,
    `${membership}/invoices`,
    `${membership}/directory`,
    `${membership}/directory/settings`,
    "/o/new",
  ]) {
    await checkPage(page, testInfo, path);
  }
});

test("organization officer pages", async ({ page }, testInfo) => {
  const run = Date.now().toString(36);
  const slug = `e2e-ui-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

  await signIn(page, `e2e.ui.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E UI Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));

  await page.goto(`/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Yearly", approval: "Officer review" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  for (const path of [
    "dashboard",
    "setup",
    "members",
    "applications",
    "levels",
    "levels/new",
    "fields",
    "fields/new",
    "invoices",
    "payments",
    "payments/report",
    "renewals",
    "settings",
    "audit",
  ]) {
    await checkPage(page, testInfo, `/o/${slug}/${path}`);
  }
});
