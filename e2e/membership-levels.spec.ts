import { expect, test } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, signIn } from "./helpers";

/*
 * MEM-03 main flow: an org owner creates a level with ₱1,200.00 yearly dues, moves it to the top
 * of the list, and a signed-out visitor sees it first on the public join page.
 * Fake data only: a fresh @example.com user and a fresh org per run.
 */
test("owner creates a ₱1,200.00 yearly level, moves it to the top, and it shows first on the join page", async ({
  page,
  browser,
}) => {
  const run = Date.now().toString(36);
  const slug = `e2e-levels-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

  await signIn(page, `e2e.owner.${run}@${domain}`);

  // A new org makes the signed-in user its owner.
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Levels Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));

  // An existing level, so the new one starts below it.
  await page.goto(`/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Yearly" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  await page.getByRole("link", { name: "Create level" }).first().click();
  await fillLevelForm(page, { name: "Gold", dues: "1,200.00", period: "Yearly", approval: "Officer review" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  const rows = page.getByRole("table").first().getByRole("row");
  // Header row + 2 levels; new levels go to the end.
  await expect(rows.nth(2).getByRole("rowheader")).toContainText("Gold");
  await expect(rows.nth(2)).toContainText("₱1,200.00");
  await expect(rows.nth(2)).toContainText("Every year");

  await page.getByRole("button", { name: "Move Gold up" }).click();
  await expect(page.getByText("Order saved: Gold is now 1 of 2.")).toBeVisible();
  await expect(rows.nth(1).getByRole("rowheader")).toContainText("Gold");
  await expect(page.getByRole("button", { name: "Move Gold up" })).toBeDisabled();

  // The public join page, as a signed-out visitor.
  const visitor = await browser.newContext();
  const joinPage = await visitor.newPage();
  await joinPage.goto(`/apply/${slug}`);
  const levels = joinPage.getByRole("list", { name: "Membership levels" }).getByRole("listitem");
  await expect(levels).toHaveCount(2);
  await expect(levels.first()).toContainText("Gold");
  await expect(levels.first()).toContainText("₱1,200.00 / year");
  await expect(levels.nth(1)).toContainText("Regular");
  await visitor.close();
});
