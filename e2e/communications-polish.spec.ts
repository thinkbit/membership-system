import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, rpcAsUser, selectAsUser, signIn } from "./helpers";

/*
 * MEM-09-4 polish: axe finds no serious or critical issues on the Communications pages (375 px and
 * 1440 px, light and dark), merge fields are inserted from the labelled picker, the outbox viewer
 * and email preview fit 375 px without sideways scrolling (long unbroken subject and address),
 * times read like "15 Dec 2026, 9:00 AM" and the outbox says the emails are simulated.
 * Fake data only: a fresh @example.com owner, org and member per run.
 */

async function gotoAsOfficer(page: Page, path: string) {
  await page.goto(path);
  if (new URL(page.url()).pathname.startsWith("/mfa/setup")) {
    await completeOfficerMfa(page);
    await page.goto(path);
  }
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[?]/g, "\\?")}$`));
}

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

/** At 375 px the page does not scroll sideways. */
async function expectNoHorizontalScroll(page: Page) {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto(page.url());
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${page.url()} scrolls sideways at 375 px`).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 720 });
}

const MANILA_TIME = /\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4}, \d{1,2}:\d{2} (AM|PM)/;

test("Communications pages pass axe, fit 375 px and insert merge fields from the picker", async ({ page }) => {
  test.setTimeout(300_000);
  const run = Date.now().toString(36);
  const slug = `e2e-mem09p-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const memberEmail = `mem09.polish.member.with.a.rather.long.address.${run}@${domain}`;
  const longSubject = `Reminder-${"x".repeat(60)}-${run}`;

  await signIn(page, `mem09.polish.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Polish Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));

  await gotoAsOfficer(page, `/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "1500", period: "Yearly" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  const owner = page.context();
  const [org] = await selectAsUser<{ id: string }>(owner, `organizations?select=id&slug=eq.${slug}`);
  const [level] = await selectAsUser<{ id: string }>(owner, `membership_levels?select=id&org_id=eq.${org.id}`);
  await rpcAsUser(owner, "import_members", {
    p_org: org.id,
    p_rows: [{ full_name: `Pia Prueba ${run}`, email: memberEmail, level_id: level.id, status: "active", joined_on: "2026-01-01", expires_on: "2026-12-31" }],
  });

  // Template editor: insert merge fields from the picker at the cursor.
  await gotoAsOfficer(page, `/o/${slug}/templates/new`);
  await expectNoBlockingAxeIssues(page);
  await expectNoHorizontalScroll(page);
  await page.getByLabel("Template name").fill("Reminder");
  await page.getByLabel("Subject").fill(longSubject);
  const body = page.getByLabel("Email text");
  await body.fill("Hi , see you.");
  await body.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3));
  const picker = page.getByRole("group", { name: "Insert a merge field" });
  await picker.getByRole("button", { name: /\{\{name\}\}/ }).click();
  await expect(body).toHaveValue("Hi {{name}}, see you.");
  await expect(body).toBeFocused();
  await page.keyboard.type(" ");
  await picker.getByRole("button", { name: /\{\{amount\}\}/ }).press("Enter");
  await expect(body).toHaveValue("Hi {{name}} {{amount}}, see you.");
  // The insert is in the undo history.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(body).toHaveValue("Hi {{name}} , see you.");
  await picker.getByRole("button", { name: /\{\{amount\}\}/ }).click();
  await expect(body).toHaveValue("Hi {{name}} {{amount}}, see you.");
  await expect(page.getByRole("region", { name: "Preview of the email" })).toContainText("Hi Ana Sample ₱1,500.00, see you.");
  await page.getByRole("button", { name: "Create template" }).click();
  await expect(page.getByText("Template created.")).toBeVisible();
  await expectNoBlockingAxeIssues(page);

  // Edit page (with the queue form); queue it for the member.
  await page.getByRole("link", { name: "Reminder" }).click();
  await expect(page.getByLabel("Template name")).toHaveValue("Reminder");
  await expectNoBlockingAxeIssues(page);
  const member = page.getByLabel("Member", { exact: true });
  await member.selectOption((await member.locator("option", { hasText: `Pia Prueba ${run}` }).getAttribute("value"))!);
  await page.getByRole("button", { name: "Queue email" }).click();
  await expect(page.getByText("Email queued in the outbox.")).toBeVisible();

  // Announcement: the picker works on this form too; send it to everyone (1 member).
  await gotoAsOfficer(page, `/o/${slug}/announcements/new`);
  await expectNoBlockingAxeIssues(page);
  await page.getByLabel("Subject").fill(`Homecoming ${run}`);
  await page.getByLabel("Announcement text").fill("Dear ");
  await page.getByRole("group", { name: "Insert a merge field" }).getByRole("button", { name: /\{\{org\}\}/ }).click();
  await expect(page.getByLabel("Announcement text")).toHaveValue("Dear {{org}}");
  await page.getByRole("button", { name: "Send to 1 member" }).click();
  await page.getByRole("alertdialog", { name: "Send this announcement?" }).getByRole("button", { name: "Send announcement" }).click();
  await expect(page.getByText("Announcement sent to 1 member.")).toBeVisible();

  // Sent log: Manila time written out.
  const log = page.getByRole("table", { name: "Sent announcements" });
  await expect(log.getByRole("row", { name: new RegExp(`Homecoming ${run}`) })).toContainText(MANILA_TIME);
  await expectNoBlockingAxeIssues(page);
  await expectNoHorizontalScroll(page);
  await log.getByRole("link", { name: `Homecoming ${run}` }).click();
  await expectNoBlockingAxeIssues(page);

  // Outbox list and email preview.
  await gotoAsOfficer(page, `/o/${slug}/outbox`);
  await expect(page.getByText("These emails are simulated and never sent.")).toBeVisible();
  const table = page.getByRole("table", { name: "Emails in the outbox" });
  await expect(table.getByRole("row", { name: new RegExp(longSubject) })).toContainText(MANILA_TIME);
  await expectNoBlockingAxeIssues(page);
  await expectNoHorizontalScroll(page);
  await table.getByRole("link", { name: longSubject }).click();
  const preview = page.getByRole("region", { name: "Email preview" });
  await expect(preview).toContainText(`Hi Pia Prueba ${run} ₱1,500.00, see you.`);
  await expect(preview).toContainText(MANILA_TIME);
  await expect(page.getByText("It is simulated and was never sent to a real inbox.")).toBeVisible();
  await expectNoBlockingAxeIssues(page);
  await expectNoHorizontalScroll(page);
});
