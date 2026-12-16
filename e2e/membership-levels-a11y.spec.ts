import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, signIn } from "./helpers";

/*
 * MEM-03-4 "Done when": axe reports no critical or serious issues on the level list, the create
 * and edit form (also with field errors) and the archive confirmation, at 375 px and 1440 px.
 * Also checks the polish items: ₱ dues shown with 2 decimals, "1,500.50" accepted, plain-word
 * options, no sideways page scroll at 375 px, and reordering with the keyboard through the
 * labelled move up / move down buttons (focus stays on the moved level).
 *
 * Needs the local stack, like the other e2e specs. Fake data only: a fresh @example.com owner and
 * org per run. The full axe results of each state are attached to the report (axe-<state>.json).
 */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);
const VIEWPORTS = [
  { name: "375px", width: 375, height: 812 },
  { name: "1440px", width: 1440, height: 900 },
] as const;

/** Runs axe on the settled page and fails on any critical or serious violation. */
async function expectNoSeriousAxeIssues(page: Page, testInfo: TestInfo, state: string) {
  await page.waitForLoadState("load");
  await page.waitForFunction(() => document.title.trim().length > 0);
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));

  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  await testInfo.attach(`axe-${state}.json`, { body: JSON.stringify(results, null, 2), contentType: "application/json" });

  const blocking = results.violations.filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ""));
  expect(
    blocking.map((violation) => ({
      rule: violation.id,
      impact: violation.impact,
      help: violation.help,
      targets: violation.nodes.map((node) => node.target.join(" ")),
    })),
    `axe critical/serious issues on "${state}"`,
  ).toEqual([]);
}

async function expectNoSidewaysScroll(page: Page, state: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${state}: no sideways page scroll`).toBeLessThanOrEqual(1);
}

test.describe.configure({ timeout: 300_000 });

test("level list, create and edit form and archive confirmation pass axe at 375 px and 1440 px", async ({
  page,
}, testInfo) => {
  const run = Date.now().toString(36);
  const slug = `e2e-levels-a11y-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

  await signIn(page, `e2e.levels.a11y.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Levels A11y Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));

  // Two levels; the second has comma-grouped dues with centavos and a member limit.
  await page.goto(`/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Every year" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  await page.goto(`/o/${slug}/levels/new`);
  await fillLevelForm(page, {
    name: "Gold",
    dues: "1,500.50",
    period: "Every year",
    approval: "An officer reviews each application",
  });
  await page.getByLabel("Maximum members (optional)").fill("25");
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const at = viewport.name;

    // Level list: dues with ₱ and 2 decimals, plain-word options, no sideways scroll on a phone.
    await page.goto(`/o/${slug}/levels`);
    const list = viewport.width < 768 ? page.getByRole("list", { name: /Active membership levels/ }) : page.getByRole("table");
    await expect(list).toBeVisible();
    await expect(list).toContainText("₱1,500.50");
    await expect(list).toContainText("₱500.00");
    await expect(list).toContainText("Every year");
    await expect(list).toContainText("An officer reviews each application");
    await expectNoSidewaysScroll(page, `level list ${at}`);
    await expectNoSeriousAxeIssues(page, testInfo, `level-list-${at}`);

    // Keyboard reorder: Tab to "Move Gold up", press Enter; Gold goes first and focus stays on it.
    const moveUp = page.getByRole("button", { name: "Move Gold up" });
    await moveUp.focus();
    await expect(moveUp).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Order saved: Gold is now 1 of 2.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Move Gold up" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Move Gold down" })).toBeFocused();
    await expectNoSeriousAxeIssues(page, testInfo, `level-list-after-move-${at}`);
    // And back down with the keyboard, so the next viewport starts from the same order.
    await page.keyboard.press("Enter");
    await expect(page.getByText("Order saved: Gold is now 2 of 2.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Move Gold up" })).toBeFocused();

    // Create form, empty and after a rejected save (field errors).
    await page.goto(`/o/${slug}/levels/new`);
    await expect(page.getByRole("radio", { name: /Every year/ })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Applicants join right away/ })).toBeVisible();
    await expectNoSidewaysScroll(page, `create form ${at}`);
    await expectNoSeriousAxeIssues(page, testInfo, `create-form-${at}`);
    await page.getByLabel("Dues (₱)").fill("12.345");
    await page.getByRole("button", { name: "Create level" }).click();
    await expect(page.getByText("Enter the level name.")).toBeVisible();
    await expect(page.getByText("Use at most two decimal places (centavos).")).toBeVisible();
    await expectNoSeriousAxeIssues(page, testInfo, `create-form-errors-${at}`);

    // Edit form: saved dues come back with 2 decimals; typed dues are tidied on blur.
    await page.goto(`/o/${slug}/levels`);
    await page.getByRole("link", { name: "Edit Gold" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Edit Gold" })).toBeVisible();
    const dues = page.getByLabel("Dues (₱)");
    await expect(dues).toHaveValue("1,500.50");
    await dues.fill("1500.5");
    await dues.blur();
    await expect(dues).toHaveValue("1,500.50");
    await expectNoSidewaysScroll(page, `edit form ${at}`);
    await expectNoSeriousAxeIssues(page, testInfo, `edit-form-${at}`);

    // Archive confirmation: opens as a dialog, Cancel closes it and nothing is archived.
    await page.getByRole("button", { name: "Archive level" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/Archive the level .Gold.\?/);
    await expectNoSeriousAxeIssues(page, testInfo, `archive-confirmation-${at}`);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("button", { name: "Archive level" })).toBeFocused();
  }
});
