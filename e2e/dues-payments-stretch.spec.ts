import { readFile } from "node:fs/promises";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, selectAsUser, signIn, setAnniversaryYear } from "./helpers";

/*
 * MEM-06-5 (Stretch): partial payments and the payments report.
 *
 * A member pays a ₱1,000.00 invoice in two parts. After the treasurer confirms ₱300.00 the
 * invoice shows amount paid and balance and stays unpaid (the member stays pending payment); the
 * report shows ₱300.00 collected and ₱700.00 outstanding, and its CSV has the same totals. A
 * payment above the ₱700.00 balance is refused. Once the second ₱700.00 is confirmed the invoice
 * is paid and the member is active.
 *
 * Setup as in dues-payments.spec.ts: fresh org, level, treasurer and member per run, all invented
 * @example.com users (fake data only).
 */

const PNG_PROOF = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function gotoAsOfficer(page: Page, path: string) {
  await page.goto(path);
  if (new URL(page.url()).pathname.startsWith("/mfa/setup")) {
    await completeOfficerMfa(page);
    await page.goto(path);
  }
  await expect(page).toHaveURL(new RegExp(`${path.replace(/[?]/g, "\\?")}$`));
}

async function newPage(browser: Browser) {
  const context = await browser.newContext({ acceptDownloads: true });
  return { context, page: await context.newPage() };
}

async function sendProof(page: Page, invoiceNo: string, amount: string, reference: string) {
  const card = page.getByRole("listitem", { name: `Invoice ${invoiceNo}` });
  await card.getByLabel("Amount you paid (₱)").fill(amount);
  await card.getByRole("radio", { name: "GCash" }).check();
  await card.getByLabel("Reference number").fill(reference);
  await card.getByLabel("Choose screenshot or file").setInputFiles({ name: "gcash.png", mimeType: "image/png", buffer: PNG_PROOF });
  await card.getByRole("button", { name: `Send proof for ${invoiceNo}` }).click();
}

test("a member pays an invoice in two parts and the payments report and CSV follow", async ({ page, browser }) => {
  const run = Date.now().toString(36);
  const slug = `e2e-part-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const member = { name: `Lito Prueba ${run}`, email: `e2e.part.member.${run}@${domain}` };
  const treasurerEmail = `e2e.part.treasurer.${run}@${domain}`;
  const ref1 = `GC${run.toUpperCase()}P1`;
  const ref2 = `GC${run.toUpperCase()}P2`;

  // Owner: org, ₱1,000 yearly level, treasurer invite, approve an applicant (first invoice).
  await signIn(page, `e2e.part.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Partial Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await expect(page).toHaveURL(new RegExp(`/(mfa/setup|o/${slug})`));

  await gotoAsOfficer(page, `/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "1000", period: "Yearly", approval: "Officer review" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();
  // The first invoice is the full yearly dues only in an anniversary-year org (MEM-03-5 pro-rates calendar years).
  await setAnniversaryYear(page, slug);

  await gotoAsOfficer(page, `/o/${slug}/settings`);
  await page.getByLabel("Email address").fill(treasurerEmail);
  await page.getByRole("radio", { name: /Treasurer/ }).check();
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("status").filter({ hasText: `Invitation queued for ${treasurerEmail}` })).toBeVisible();

  const applicant = await browser.newContext();
  const join = await applicant.newPage();
  await join.goto(`/o/${slug}/join`);
  await join.getByRole("radio", { name: /Regular/ }).check();
  await join.getByLabel("Full name", { exact: true }).fill(member.name);
  await join.getByLabel("Email address", { exact: true }).fill(member.email);
  await join.getByRole("checkbox", { name: /privacy notice/ }).check();
  await join.getByRole("button", { name: "Submit application" }).click();
  await expect(join.getByRole("heading", { name: "Application sent" })).toBeVisible();
  await applicant.close();

  await gotoAsOfficer(page, `/o/${slug}/applications`);
  await page.getByRole("button", { name: `Approve ${member.name}` }).click();
  await page
    .getByRole("alertdialog", { name: `Approve ${member.name}?` })
    .getByRole("button", { name: "Approve", exact: true })
    .click();
  await expect(page.getByRole("status").filter({ hasText: `${member.name} approved as member` })).toBeVisible();

  // Member: the amount starts at the balance; they send ₱300.00 of ₱1,000.00.
  const memberSide = await newPage(browser);
  const memberPage = memberSide.page;
  await signIn(memberPage, member.email);
  await memberPage.goto("/invoices");
  const invoiceNo = (await memberPage.getByText(/INV-\d{5}/).first().innerText()).match(/INV-\d{5}/)![0];
  const card = memberPage.getByRole("listitem", { name: `Invoice ${invoiceNo}` });
  await expect(card.getByLabel("Amount you paid (₱)")).toHaveValue("1,000.00");
  await sendProof(memberPage, invoiceNo, "300", ref1);
  await expect(card.getByRole("status")).toContainText("Proof of ₱300.00 sent");

  // Treasurer: the queue flags a partial payment; the dialog says the invoice stays unpaid.
  const treasurerSide = await newPage(browser);
  const treasurer = treasurerSide.page;
  await signIn(treasurer, treasurerEmail);
  await gotoAsOfficer(treasurer, `/o/${slug}/payments`);
  const item = treasurer.getByRole("listitem").filter({ hasText: ref1 });
  await expect(item).toContainText("Partial payment");
  await expect(item).toContainText(`After confirming, ₱700.00 is still to be paid on ${invoiceNo}.`);
  await item.getByRole("button", { name: `Confirm payment for ${invoiceNo} from ${member.name}` }).click();
  const dialog = treasurer.getByRole("alertdialog", { name: `Confirm ₱300.00 from ${member.name} for ${invoiceNo}?` });
  await expect(dialog).toContainText(`stays unpaid with a balance of ₱700.00`);
  await dialog.getByRole("button", { name: `Confirm payment for ${invoiceNo}` }).click();
  await expect(treasurer.getByRole("status").filter({ hasText: `confirmed as a partial payment` })).toBeVisible();

  // Member: amount paid and balance; the invoice stays unpaid and the member pending payment.
  await memberPage.goto("/invoices");
  await expect(card).toContainText("Amount paid");
  await expect(card).toContainText("₱300.00");
  await expect(card).toContainText("Balance");
  await expect(card).toContainText("₱700.00");
  await expect(card.getByRole("link", { name: /Receipt OR-\d{5}/ })).toBeVisible();
  const [pending] = await selectAsUser<{ status: string }>(
    memberSide.context,
    `members?select=status&email=eq.${encodeURIComponent(member.email)}`,
  );
  expect(pending.status).toBe("pending_payment");

  // Officer invoice list shows paid and balance too.
  await gotoAsOfficer(treasurer, `/o/${slug}/invoices`);
  const row = treasurer.getByRole("row").filter({ hasText: invoiceNo });
  await expect(row).toContainText("Paid₱300.00");
  await expect(row).toContainText("Balance₱700.00");

  // Report: this year's totals, and the CSV with the same totals.
  await gotoAsOfficer(treasurer, `/o/${slug}/payments/report`);
  const totals = treasurer.getByRole("region", { name: /^Jan 1, \d{4} – Dec 31, \d{4}$/ });
  await expect(totals).toContainText("Collected₱300.00");
  await expect(totals).toContainText("Outstanding₱700.00");
  await expect(totals).toContainText("Waived₱0.00");
  const downloadStarted = treasurer.waitForEvent("download");
  await treasurer.getByRole("link", { name: /Download CSV/ }).click();
  const csv = (await readFile((await (await downloadStarted).path())!)).toString("utf8").replace(/^﻿/, "");
  const lines = csv.trimEnd().split("\r\n");
  expect(lines).toHaveLength(3);
  expect(lines[1]).toContain(`${invoiceNo},${member.name},`);
  expect(lines[1]).toMatch(/,Unpaid,1000\.00,300\.00,700\.00,0\.00$/);
  expect(lines[2]).toBe("Total,1 invoices,,,,,,1000.00,300.00,700.00,0.00");

  // Member: more than the balance is refused on the amount field; then the rest is sent.
  await memberPage.goto("/invoices");
  await sendProof(memberPage, invoiceNo, "700.01", ref2);
  await expect(card.getByText("The payment is more than the balance of ₱700.00. Enter ₱700.00 or less.")).toBeVisible();
  await sendProof(memberPage, invoiceNo, "700", ref2);
  await expect(card.getByRole("status")).toContainText("Proof of ₱700.00 sent");

  // Treasurer confirms the rest: the invoice is paid and the member active.
  await gotoAsOfficer(treasurer, `/o/${slug}/payments`);
  const last = treasurer.getByRole("listitem").filter({ hasText: ref2 });
  await expect(last).not.toContainText("Partial payment");
  await last.getByRole("button", { name: `Confirm payment for ${invoiceNo} from ${member.name}` }).click();
  const final = treasurer.getByRole("alertdialog", { name: `Confirm ₱700.00 from ${member.name} for ${invoiceNo}?` });
  await expect(final).toContainText(`Invoice ${invoiceNo} is marked paid`);
  await final.getByRole("button", { name: `Confirm payment for ${invoiceNo}` }).click();
  await expect(treasurer.getByRole("status").filter({ hasText: `${member.name}'s invoice is paid` })).toBeVisible();

  const [active] = await selectAsUser<{ status: string; expires_on: string | null }>(
    memberSide.context,
    `members?select=status,expires_on&email=eq.${encodeURIComponent(member.email)}`,
  );
  expect(active.status).toBe("active");
  expect(active.expires_on).not.toBeNull();

  await gotoAsOfficer(treasurer, `/o/${slug}/payments/report`);
  const finalTotals = treasurer.getByRole("region", { name: /^Jan 1, \d{4} – Dec 31, \d{4}$/ });
  await expect(finalTotals).toContainText("Collected₱1,000.00");
  await expect(finalTotals).toContainText("Outstanding₱0.00");

  await memberSide.context.close();
  await treasurerSide.context.close();
});
