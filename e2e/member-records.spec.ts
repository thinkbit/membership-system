import { readFile } from "node:fs/promises";

import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, signIn } from "./helpers";

/** No serious or critical axe issues at 375 px and 1440 px, in light and dark mode. */
async function expectNoBlockingAxeIssues(page: Page) {
  const url = page.url();
  for (const width of [375, 1440]) {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      await page.goto(url);
      const { violations } = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
        .analyze();
      const blocking = violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id);
      expect(blocking, `${url} ${width}px ${colorScheme}`).toEqual([]);
    }
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ colorScheme: "light" });
}

/*
 * MEM-05-2 main flow: an org owner imports members from a CSV (bad and duplicate rows are listed
 * row by row and skipped), exports the filtered table, suspends a member with a reason and sees it
 * in the status history timeline. Fake data only: a fresh @example.com user and org per run.
 */
test("owner imports members from CSV, exports the filtered list and suspends a member with a reason", async ({ page }) => {
  const run = Date.now().toString(36);
  const slug = `e2e-mem05-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

  await signIn(page, `mem05.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Records Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));

  await page.goto(`/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Yearly" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  // Empty table.
  await page.goto(`/o/${slug}/members`);
  await expect(page.getByRole("heading", { name: "No members yet" })).toBeVisible();

  // Import: rows 2 and 3 are valid, row 4 has no email, rows 5 and 6 share an email.
  const csv = [
    "full_name,email,level,batch,status,joined_on,expires_on",
    `Ana Sample,ana.${run}@example.com,Regular,2010,Active,2026-01-15,2026-12-31`,
    `Ben Sample,ben.${run}@example.com,Regular,2011,,2026-01-15,2026-12-31`,
    "Cora Sample,,Regular,2012,,,",
    `Dan Sample,dan.${run}@example.com,Regular,,,,`,
    `Dan Again,DAN.${run}@example.com,Regular,,,,`,
  ].join("\n");
  await page.getByRole("link", { name: "Import members from CSV" }).click();
  await expect(page).toHaveURL(new RegExp(`/o/${slug}/members/import`));
  await expectNoBlockingAxeIssues(page);
  const chooseFile = (name: string) =>
    page.getByLabel("CSV file").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(csv) });

  await chooseFile("members.csv");
  await page.getByRole("button", { name: "Import members" }).click();
  const report = page.getByRole("list", { name: "Rows not imported" });
  await expect(page.getByText("2 members imported out of 5 rows.")).toBeVisible();
  await expect(report).toContainText("Row 4: The email is missing.");
  await expect(report).toContainText("Row 5: The same email is also on row 6, so neither row was imported.");
  await expect(report).toContainText("Row 6: The same email is also on row 5, so neither row was imported.");

  // The same file again: the imported emails are now duplicates of existing members.
  await chooseFile("members-again.csv");
  await page.getByRole("button", { name: "Import members" }).click();
  await expect(page.getByText("0 members imported out of 5 rows.")).toBeVisible();
  await expect(report).toContainText("Row 2: A member of this organization already uses this email.");

  // Search, then export exactly the matching members.
  await page.goto(`/o/${slug}/members`);
  await expect(page.getByRole("table").getByRole("rowheader")).toHaveCount(2);
  await page.getByLabel("Search", { exact: true }).fill("Ana");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("table").getByRole("rowheader")).toHaveCount(1);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: /Export 1 to CSV/ }).click();
  const download = await downloadPromise;
  const exported = await readFile((await download.path())!, "utf8");
  expect(exported).toContain(`ana.${run}@example.com`);
  expect(exported).not.toContain(`ben.${run}@example.com`);

  // No search results.
  await page.getByLabel("Search", { exact: true }).fill("nobody-by-this-name");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No members match" })).toBeVisible();

  // Suspend Ana with a reason; the lifecycle hides moves it does not allow.
  await page.goto(`/o/${slug}/members?q=Ana`);
  await page.getByRole("link", { name: "Ana Sample" }).click();
  await page.getByRole("link", { name: "Edit member" }).click();
  await page.getByLabel("Status", { exact: true }).selectOption("suspended");
  await page.getByLabel("Reason for the status change").fill("Unpaid dues after two reminders");
  await page.locator("form", { has: page.getByLabel("Status", { exact: true }) }).getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Status and dates saved.")).toBeVisible();

  const timeline = page.getByRole("list", { name: "Status changes, newest first" });
  await expect(timeline.getByRole("listitem").first()).toContainText("Suspended");
  await expect(timeline.getByRole("listitem").first()).toContainText("Unpaid dues after two reminders");
  await expect(timeline.getByRole("listitem").last()).toContainText("Imported from CSV");
  await expectNoBlockingAxeIssues(page);

  await page.getByRole("link", { name: "Edit member" }).click();
  await expect(page.getByLabel("Status", { exact: true }).locator("option")).toHaveText(["Suspended (current)", "Active", "Archived"]);
  await expectNoBlockingAxeIssues(page);
});
