import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, signIn } from "./helpers";

/*
 * MEM-02-5 "Done when": the owner opens the audit log and sees the level they just created and
 * edited, newest first, with who, what, when and the dues before and after; axe reports no
 * critical or serious issues at 375 px and 1440 px; at 375 px the table scrolls inside its own
 * box and the page does not scroll sideways. A plain member gets the 403 page and no audit data.
 * Fake data only: a fresh @example.com owner and org per run, and the seeded member.
 */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);

async function expectNoSeriousAxeIssues(page: Page, testInfo: TestInfo, state: string) {
  await page.waitForLoadState("load");
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  await testInfo.attach(`axe-${state}.json`, { body: JSON.stringify(results, null, 2), contentType: "application/json" });
  const blocking = results.violations.filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ""));
  expect(
    blocking.map((violation) => ({ rule: violation.id, impact: violation.impact, targets: violation.nodes.map((n) => n.target.join(" ")) })),
    `axe critical/serious issues on "${state}"`,
  ).toEqual([]);
}

const VIEWPORTS = [
  { name: "375px", width: 375, use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } },
  { name: "desktop", width: 1440, use: { viewport: { width: 1440, height: 900 } } },
];

for (const viewport of VIEWPORTS) {
  test.describe(`at ${viewport.name}`, () => {
    test.use(viewport.use);

    test("owner sees level changes newest first with before/after values; axe clean", async ({ page }, testInfo) => {
      test.setTimeout(120_000);
      const run = `${Date.now().toString(36)}${viewport.name.replace(/\W/g, "")}`;
      const slug = `e2e-audit-${run}`;
      const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

      await signIn(page, `e2e.audit.${run}@${domain}`);
      await page.goto("/o/new");
      await page.getByLabel("Organization name").fill(`E2E Audit Club ${run}`);
      await page.getByLabel("Web address").fill(slug);
      await page.getByRole("button", { name: /create/i }).click();
      await completeOfficerMfa(page);

      // Create a level, then raise its dues.
      await page.goto(`/o/${slug}/levels/new`);
      await fillLevelForm(page, { name: "Regular", dues: "500", period: "Yearly" });
      await page.getByRole("button", { name: "Create level" }).click();
      await expect(page.getByText("Level created.")).toBeVisible();
      await page.getByRole("link", { name: "Edit Regular" }).click();
      await page.getByLabel("Dues (₱)").fill("650");
      await page.getByRole("button", { name: "Save changes" }).click();
      await expect(page).toHaveURL(new RegExp(`/o/${slug}/levels\\?saved=updated`));

      await page.getByRole("link", { name: "Audit log" }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Audit log" })).toBeVisible();

      const rows = page.getByRole("region", { name: /Audit entries/ }).getByRole("row");
      // Newest first: the edit, then the create (then the owner role from creating the org).
      await expect(rows.nth(1)).toContainText("Level edited");
      await expect(rows.nth(1)).toContainText("Dues: ₱500.00");
      await expect(rows.nth(1)).toContainText("Dues: ₱650.00");
      await expect(rows.nth(1)).toContainText(`e2e.audit.${run}@${domain}`);
      await expect(rows.nth(2)).toContainText("Level created");
      await expect(rows.nth(2)).toContainText("New record");
      await expect(rows.nth(3)).toContainText("Officer role created");

      await expectNoSeriousAxeIssues(page, testInfo, "audit-log");

      const widths = await page.evaluate(() => {
        const region = document.querySelector('[role="region"][aria-label^="Audit entries"]') as HTMLElement;
        return { page: document.documentElement.scrollWidth, region: region.clientWidth, table: region.scrollWidth };
      });
      expect(widths.page).toBeLessThanOrEqual(viewport.width);
      if (viewport.width === 375) expect(widths.table).toBeGreaterThan(widths.region);
    });
  });
}

test("a member gets the 403 page on the audit log", async ({ page }) => {
  const domains = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",").map((d) => d.trim().toLowerCase());
  test.skip(!domains.includes("example.com"), "The seeded member uses @example.com; allow that domain locally.");

  await signIn(page, "alumni.member@example.com");
  // Like the other officer pages under /o/<slug>, the page streams behind o/[slug]/loading.tsx, so
  // Next sends the 403 page with HTTP 200 (see dues-payments.spec.ts). What matters is that the
  // member sees the 403 page and no audit data reaches the browser, in the HTML or the RSC payload.
  const response = await page.goto("/o/sample-alumni/audit");
  expect(response?.ok()).toBe(true);
  await expect(page.getByRole("heading", { level: 1, name: "403 · Access denied" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Audit log" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: /Audit entries/ })).toHaveCount(0);
  const html = (await response?.text()) ?? "";
  expect(html).toContain("403 · Access denied");
  expect(html).not.toMatch(/\b(membership_level|member|invoice|payment|org_role)\.(create|update|delete)\b/);
  expect(html).not.toContain("Audit entries");
});
