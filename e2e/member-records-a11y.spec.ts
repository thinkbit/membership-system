import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, signIn } from "./helpers";

/*
 * MEM-05-4 "Done when": axe reports no critical or serious issues on the members table, the member
 * detail page, the edit form and the import page (also in their empty, no-results, error and report
 * states), at 375 px and 1440 px in light and dark mode; at 375 px the table keeps its key columns
 * and nothing scrolls sideways, at 1440 px every column fits; search, filters, sorting and paging
 * work by keyboard and sorted columns announce their direction; status badges are text; import
 * report lines name the row and the problem in plain words.
 * Fake data only: a fresh @example.com owner and org per run, members imported from a CSV.
 */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const VIEWPORTS = [
  { name: "375px", width: 375, height: 812 },
  { name: "1440px", width: 1440, height: 900 },
] as const;

async function expectNoSeriousAxeIssues(page: Page, testInfo: TestInfo, state: string) {
  await page.waitForLoadState("load");
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  await testInfo.attach(`axe-${state}.json`, { body: JSON.stringify(results, null, 2), contentType: "application/json" });
  const blocking = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({ rule: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target.join(" ")) }));
  expect(blocking, `axe critical/serious issues on "${state}"`).toEqual([]);
}

async function expectNoSidewaysScroll(page: Page, state: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${state}: no sideways page scroll`).toBeLessThanOrEqual(1);
}

/** axe in light and dark mode at both widths, plus the sideways-scroll check. `prepare` re-creates the state after each load. */
async function checkEverywhere(page: Page, testInfo: TestInfo, state: string, prepare?: () => Promise<void>) {
  const url = page.url();
  for (const viewport of VIEWPORTS) {
    for (const colorScheme of ["light", "dark"] as const) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.emulateMedia({ colorScheme });
      await page.goto(url);
      if (prepare) await prepare();
      await expectNoSeriousAxeIssues(page, testInfo, `${state}-${viewport.name}-${colorScheme}`);
      await expectNoSidewaysScroll(page, `${state} ${viewport.name} ${colorScheme}`);
    }
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "light" });
}

test("member records pages are accessible, responsive and keyboard friendly", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const run = Date.now().toString(36);
  const slug = `e2e-mem054-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

  await signIn(page, `mem054.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Polish Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));

  await page.goto(`/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Yearly" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  // Empty table and import page before any member.
  await page.goto(`/o/${slug}/members`);
  await expect(page.getByRole("heading", { name: "No members yet" })).toBeVisible();
  await checkEverywhere(page, testInfo, "members-empty");
  await page.goto(`/o/${slug}/members/import`);
  await checkEverywhere(page, testInfo, "import");

  // 30 members in every importable status (two pages of 25), plus three bad rows for the report.
  const statuses = ["Active", "Grace period", "Lapsed", "Suspended", "Archived"];
  const csv = [
    "full_name,email,level,batch,status,joined_on,expires_on",
    ...Array.from({ length: 30 }, (_, i) => {
      const n = String(i + 1).padStart(2, "0");
      return `Polish Member ${n} Dela Cruz-Santos,polish.${n}.${run}@example.com,Regular,20${n},${statuses[i % 5]},2026-01-15,2026-12-31`;
    }),
    `No Email Sample,,Regular,,,,`,
    `Bad Level Sample,bad.level.${run}@example.com,Platinum,,,,`,
    `Bad Status Sample,bad.status.${run}@example.com,Regular,,Retired,,`,
  ].join("\n");
  const importFile = async () => {
    await page.getByLabel("CSV file").setInputFiles({ name: "members.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await page.getByRole("button", { name: "Import members" }).click();
    await expect(page.getByRole("list", { name: "Rows not imported" })).toBeVisible();
  };
  await page.goto(`/o/${slug}/members/import`);
  await importFile();
  await expect(page.getByText("30 members imported out of 33 rows.")).toBeVisible();

  // Every report line names the row and the problem in plain words.
  const report = page.getByRole("list", { name: "Rows not imported" }).getByRole("listitem");
  await expect(report).toHaveText([
    "Error: Row 32: The email is missing.",
    'Error: Row 33: The level "Platinum" does not exist in this organization. Use one of: Regular.',
    "Error: Row 34: The status \"Retired\" is not a status you can import. Use one of: Active, Grace period, Lapsed, Suspended, Archived.",
  ]);
  // The report after the import (re-imported on every load: those rows are now duplicates).
  await checkEverywhere(page, testInfo, "import-report", importFile);

  // Members table.
  await page.goto(`/o/${slug}/members`);
  const table = page.getByRole("table");
  await expect(table.getByRole("rowheader")).toHaveCount(25);
  await checkEverywhere(page, testInfo, "members-table");

  // Status badges are text.
  for (const status of statuses) await expect(table.getByText(status, { exact: true }).first()).toBeVisible();

  // 1440 px: every column header is visible and the table does not scroll sideways.
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const name of ["Member no.", "Name", "Email", "Level", "Status", "Expiry date"]) {
    await expect(table.getByRole("columnheader", { name: new RegExp(`^${name.replace(".", "\\.")}`) })).toBeVisible();
  }
  const tableScroll = async () =>
    table.evaluate((el) => {
      const box = el.parentElement!;
      return box.scrollWidth - box.clientWidth;
    });
  expect(await tableScroll(), "1440 px: the table fits").toBeLessThanOrEqual(1);

  // 375 px: name, status and member number stay; email moves under the name; nothing scrolls sideways.
  await page.setViewportSize({ width: 375, height: 812 });
  for (const name of ["Member no.", "Name", "Status"]) {
    await expect(table.getByRole("columnheader", { name: new RegExp(`^${name.replace(".", "\\.")}`) })).toBeVisible();
  }
  await expect(table.getByRole("rowheader").first()).toContainText(`@example.com`);
  expect(await tableScroll(), "375 px: the table fits").toBeLessThanOrEqual(1);
  await expectNoSidewaysScroll(page, "members table 375px");
  await page.setViewportSize({ width: 1280, height: 800 });

  // Keyboard: search by typing and Enter.
  const search = page.getByLabel("Search", { exact: true });
  await search.focus();
  await page.keyboard.type("Member 0");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/q=Member\+0/);
  await expect(table.getByRole("rowheader")).toHaveCount(9);

  // Keyboard: filter by status (Tab to the select, arrow keys, Tab to Search, Enter).
  await page.goto(`/o/${slug}/members`);
  await page.getByLabel("Search", { exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Status", { exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown"); // All statuses -> Applied
  await page.keyboard.press("ArrowDown"); // -> Pending payment
  await page.keyboard.press("ArrowDown"); // -> Active
  await expect(page.getByLabel("Status", { exact: true })).toHaveValue("active");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Level", { exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Search", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/status=active/);
  await expect(table.getByRole("rowheader")).toHaveCount(6);
  await checkEverywhere(page, testInfo, "members-filtered");

  // No results.
  await page.goto(`/o/${slug}/members?q=nobody-${run}`);
  await expect(page.getByRole("heading", { name: "No members match" })).toBeVisible();
  await checkEverywhere(page, testInfo, "members-no-results");

  // Keyboard: sorting. The sorted column says so (aria-sort and the link's name).
  await page.goto(`/o/${slug}/members`);
  const nameHeader = table.getByRole("columnheader", { name: /^Name/ });
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");
  const nameSort = nameHeader.getByRole("link");
  await expect(nameSort).toHaveAccessibleName("Name, sorted A to Z. Activate to sort Z to A.");
  await nameSort.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/dir=desc/);
  await expect(table.getByRole("columnheader", { name: /^Name/ })).toHaveAttribute("aria-sort", "descending");
  await expect(table.getByRole("columnheader", { name: /^Name/ }).getByRole("link")).toHaveAccessibleName("Name, sorted Z to A. Activate to sort A to Z.");
  await expect(table.getByRole("rowheader").first()).toContainText("Polish Member 30");

  const expirySort = table.getByRole("columnheader", { name: /^Expiry date/ }).getByRole("link");
  await expect(expirySort).toHaveAccessibleName("Expiry date, not sorted. Activate to sort earliest first.");
  await expirySort.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/sort=expires_on/);
  await expect(table.getByRole("columnheader", { name: /^Expiry date/ })).toHaveAttribute("aria-sort", "ascending");
  await expect(table.getByRole("columnheader", { name: /^Name/ })).not.toHaveAttribute("aria-sort", /.*/);

  // Keyboard: paging.
  await page.goto(`/o/${slug}/members`);
  await page.getByRole("link", { name: "Next page" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expect(table.getByRole("rowheader")).toHaveCount(5);
  await page.getByRole("link", { name: "Previous page" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Page 1 of 2")).toBeVisible();

  // Detail page with its status history.
  await page.goto(`/o/${slug}/members?q=Member+01`);
  await table.getByRole("link", { name: /Polish Member 01/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Polish Member 01/ })).toBeVisible();
  await expect(page.getByRole("list", { name: "Status changes, newest first" })).toContainText("Imported from CSV");
  await checkEverywhere(page, testInfo, "member-detail");

  // Edit form, then its error state (a status change without a reason).
  await page.getByRole("link", { name: "Edit member" }).click();
  await expect(page.getByLabel("Status", { exact: true })).toBeVisible();
  await checkEverywhere(page, testInfo, "member-edit");
  const showReasonError = async () => {
    await page.getByLabel("Status", { exact: true }).selectOption("suspended");
    await page.locator("form", { has: page.getByLabel("Status", { exact: true }) }).getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByLabel("Reason for the status change")).toHaveAttribute("aria-invalid", "true");
  };
  await showReasonError();
  await checkEverywhere(page, testInfo, "member-edit-error", showReasonError);
});
