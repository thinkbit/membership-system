import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { completeOfficerMfa, signIn } from "./helpers";

/*
 * MEM-10-2: the officer dashboard shows the new-vs-lapsed chart, retention rate and dues ageing
 * sections. A brand-new org has no data, so each widget shows its empty state (the retention
 * widget still explains its formula); axe reports no serious or critical issues and the page does
 * not scroll sideways at 375 px. Exact figures are checked by supabase/tests/dashboard_reports.test.sql.
 * Fake data only: a fresh @example.com owner and org per run.
 */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);

test("owner sees the three report widgets with empty states on a new org; axe clean", async ({ page }) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const slug = `e2e-reports-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

  await signIn(page, `e2e.reports.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Reports Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);

  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(`/o/${slug}/dashboard`);
    await expect(page.getByRole("heading", { level: 2, name: "New and lapsed members" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "No new or lapsed members in the last 12 months" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Retention rate" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "No renewals were due in the last 12 months" })).toBeVisible();
    await expect(page.getByText("Retention rate = members who renewed ÷ members due to renew.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Dues ageing" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 3, name: "No overdue invoices" })).toBeVisible();
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);

    if (viewport.width === 375) {
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, "no sideways page scroll at 375 px").toBeLessThanOrEqual(1);
    }
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
    const blocking = results.violations.filter((v) => BLOCKING_IMPACTS.has(v.impact ?? ""));
    expect(
      blocking.map((v) => ({ rule: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target.join(" ")) })),
      `axe at ${viewport.width}px`,
    ).toEqual([]);
  }
});
