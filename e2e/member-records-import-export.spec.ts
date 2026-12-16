import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, signIn } from "./helpers";

/*
 * MEM-05-3 main flow: an org owner imports a 5-row CSV with one bad row, reads the row-by-row
 * report, filters the table to just the new members and exports them. The export holds exactly
 * those members, with the export columns, and a name that starts like a formula is escaped.
 * Fake data only: a fresh @example.com user and org per run.
 */
test("owner imports 5 rows with one bad row, filters to the new members and exports them", async ({ page }) => {
  const run = Date.now().toString(36);
  const slug = `e2e-mem053-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

  await signIn(page, `mem053.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Import Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));

  await page.goto(`/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Yearly" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  const importCsv = async (name: string, lines: string[]) => {
    await page.goto(`/o/${slug}/members/import`);
    await page
      .getByLabel("CSV file")
      .setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(lines.join("\n")) });
    await page.getByRole("button", { name: "Import members" }).click();
  };

  // An existing (lapsed) member, so "the new members" is a real filter.
  await importCsv("existing.csv", [
    "full_name,email,level,status,joined_on,expires_on",
    `Old Sample,old.${run}@example.com,Regular,Lapsed,2024-01-15,2024-12-31`,
  ]);
  await expect(page.getByText("1 member imported out of 1 row.")).toBeVisible();

  // The 5-row file: rows 2, 3, 5 and 6 are valid; row 4 has an impossible date.
  await importCsv("new-members.csv", [
    "full_name,email,level,batch,status,joined_on,expires_on",
    `Ana Newcomer,ana.new.${run}@example.com,Regular,2015,Grace period,2026-01-15,2026-12-31`,
    `Ben Newcomer,ben.new.${run}@example.com,Regular,2016,Grace period,2026-01-15,2026-12-31`,
    `Cora Newcomer,cora.new.${run}@example.com,Regular,2017,Grace period,2026-13-01,2026-12-31`,
    `Dan Newcomer,dan.new.${run}@example.com,Regular,2018,Grace period,2026-01-15,2026-12-31`,
    `=Formula Newcomer,eve.new.${run}@example.com,Regular,-2019,Grace period,2026-01-15,2026-12-31`,
  ]);
  await expect(page.getByText("4 members imported out of 5 rows.")).toBeVisible();
  await expect(page.getByText("1 row with errors skipped.")).toBeVisible();
  const report = page.getByRole("list", { name: "Rows not imported" });
  await expect(report.getByRole("listitem")).toHaveCount(1);
  await expect(report).toContainText('Row 4: The joined date "2026-13-01" is not a valid date. Write it as YYYY-MM-DD, like 2026-01-31.');

  // All five members are in the table; filter to the four new ones (Grace period).
  await page.goto(`/o/${slug}/members`);
  const rows = page.getByRole("table").getByRole("rowheader");
  await expect(rows).toHaveCount(5);
  await page.getByLabel("Status", { exact: true }).selectOption({ label: "Grace period" });
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/status=grace/);
  await expect(rows).toHaveCount(4);
  await expect(page.getByRole("table")).not.toContainText("Old Sample");
  await expect(page.getByRole("table")).not.toContainText("Cora Newcomer");

  // Export exactly the filtered members.
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: /Export 4 to CSV/ }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(new RegExp(`^members-${slug}-\\d{4}-\\d{2}-\\d{2}\\.csv$`));
  const exported = (await readFile((await download.path())!, "utf8")).replace(/^﻿/, "");
  const lines = exported.trim().split(/\r\n/);
  expect(lines[0]).toBe("Member no.,Name,Email,Level,Status,Batch,Joined,Expires");
  expect(lines).toHaveLength(5);
  for (const name of ["Ana Newcomer", "Ben Newcomer", "Dan Newcomer"]) expect(exported).toContain(name);
  expect(exported).not.toContain(`old.${run}@example.com`);
  expect(exported).not.toContain(`cora.new.${run}@example.com`);
  // Formula-like cells start with an apostrophe, so a spreadsheet shows them as text.
  const formulaRow = lines.find((line) => line.includes(`eve.new.${run}@example.com`))!;
  expect(formulaRow).toMatch(/,'=Formula Newcomer,/);
  expect(formulaRow).toContain(",'-2019,");
  expect(formulaRow).toMatch(/,Regular,Grace period,'-2019,2026-01-15,2026-12-31$/);
  for (const line of lines.slice(1)) {
    for (const cell of line.split(",")) expect(cell).not.toMatch(/^[=+\-@]/);
  }
});
