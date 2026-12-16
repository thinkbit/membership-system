import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import { manilaToday } from "../src/lib/domain/dashboard";
import { firstInvoiceAmountLabel, firstInvoiceNote, firstYearDues } from "../src/lib/domain/first-year-dues";
import { completeOfficerMfa, fillLevelForm, selectAsUser, signIn } from "./helpers";

/*
 * MEM-03-5: pro-rated first-year dues, end to end on the local stack. In a calendar-year org (the
 * default) an owner creates a ₱1,200.00 yearly level that needs review. A visitor sees the
 * pro-rated first invoice on the join page and applies; the owner sees the same amount on the
 * application and in the Approve dialog, approves, and the first invoice has that amount.
 * axe must report no serious or critical issues on every screen that shows the amount, at 375 px
 * and 1440 px. In January nothing is pro-rated, so the amount checks expect the full dues then.
 * Fake data only: a fresh @example.com owner and org per run.
 */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1440, height: 900 },
] as const;

async function expectNoBlockingAxeIssues(page: Page, label: string, include?: string) {
  let builder = new AxeBuilder({ page }).withTags(AXE_TAGS);
  if (include) builder = builder.include(include);
  const results = await builder.analyze();
  const blocking = results.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => ({ rule: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target.join(" ")) }));
  expect(blocking, `axe serious/critical issues on ${label}`).toEqual([]);
}

test.describe.configure({ timeout: 180_000 });

test("calendar-year org: the first invoice of a ₱1,200.00 yearly level is pro-rated, and the screens showing it pass axe", async ({
  page,
  browser,
}) => {
  const run = Date.now().toString(36);
  const slug = `e2e-prorate-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const applicant = { name: `Pia Prorata ${run}`, email: `e2e.prorate.${run}@example.com` };
  const dues = firstYearDues({ duesCentavos: 120_000, period: "year", membershipYear: "calendar", joinDate: manilaToday(new Date()) });

  await signIn(page, `e2e.prorate.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Prorate Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));

  await page.goto(`/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Gold", dues: "1,200.00", period: "Yearly", approval: "Officer review" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  // Visitor: the join page shows the pro-rated first invoice inside the level's label.
  const visitor = await browser.newContext();
  const join = await visitor.newPage();
  for (const viewport of VIEWPORTS) {
    await join.setViewportSize(viewport);
    await join.goto(`/o/${slug}/join`);
    const note = firstInvoiceNote(dues, { needsReview: true });
    if (note) {
      // Inside the radio's label, so it is part of the level's accessible name.
      await expect(join.getByRole("radio", { name: new RegExp(note.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) })).toBeVisible();
    } else {
      await expect(join.getByText(/First invoice:/)).toHaveCount(0);
    }
    await expectNoBlockingAxeIssues(join, `/o/${slug}/join at ${viewport.width}px`);
  }
  await join.getByRole("radio", { name: /Gold/ }).check();
  await join.getByLabel("Full name", { exact: true }).fill(applicant.name);
  await join.getByLabel("Email address", { exact: true }).fill(applicant.email);
  await join.getByRole("checkbox", { name: /privacy notice/ }).check();
  await join.getByRole("button", { name: "Submit application" }).click();
  await expect(join.getByRole("heading", { name: "Application sent" })).toBeVisible();
  await visitor.close();

  // Owner: the queue and the Approve dialog show the same amount.
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto(`/o/${slug}/applications`);
    const card = page.getByRole("listitem").filter({ hasText: applicant.name });
    await expect(card.getByText("First invoice if approved today")).toBeVisible();
    await expect(card.getByText(firstInvoiceAmountLabel(dues), { exact: true })).toBeVisible();
    await expectNoBlockingAxeIssues(page, `/o/${slug}/applications at ${viewport.width}px`);
  }

  await page.getByRole("button", { name: `Approve ${applicant.name}` }).click();
  const dialog = page.getByRole("alertdialog", { name: `Approve ${applicant.name}?` });
  await expect(dialog).toContainText(`for ${firstInvoiceAmountLabel(dues)}`);
  await expectNoBlockingAxeIssues(page, "the Approve dialog", '[role="alertdialog"]');
  await dialog.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: `${applicant.name} approved as member` })).toBeVisible();

  const members = await selectAsUser<{ id: string }>(page.context(), `members?select=id&email=eq.${applicant.email}`);
  expect(members).toHaveLength(1);
  const invoices = await selectAsUser<{ amount_centavos: number; status: string }>(
    page.context(),
    `invoices?select=amount_centavos,status&member_id=eq.${members[0].id}`,
  );
  expect(invoices).toEqual([{ amount_centavos: dues.amountCentavos, status: "open" }]);
});
