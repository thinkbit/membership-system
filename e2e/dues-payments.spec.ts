import { readFile } from "node:fs/promises";

import { expect, test, type Browser, type Page } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, selectAsUser, signIn, setAnniversaryYear } from "./helpers";

/*
 * MEM-06 main flow (MEM-06-3): a member uploads a GCash proof for their first invoice, a treasurer
 * confirms it in the payments queue, and the member downloads the receipt PDF.
 *
 * Setup: an owner creates an org with a yearly level, invites a treasurer, and approves a visitor's
 * application (which issues the first invoice). The member and the treasurer then sign in with
 * their own emails (the member's account links to the membership, the invite makes the treasurer
 * an officer). Fake data only: fresh @example.com users, org and member per run.
 */

/** A 1 x 1 PNG: a real image by its bytes, as the server checks. */
const PNG_PROOF = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** Opens an officer page; when the app asks for two-step verification first, sets it up and opens the page again. */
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

test("member uploads a GCash proof, the treasurer confirms it, and the member downloads the receipt PDF", async ({ page, browser }) => {
  const run = Date.now().toString(36);
  const slug = `e2e-dues-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const member = { name: `Dina Prueba ${run}`, email: `e2e.dues.member.${run}@${domain}` };
  const treasurerEmail = `e2e.dues.treasurer.${run}@${domain}`;
  const reference = `GC${run.toUpperCase()}01`;

  // Owner: a new org and a yearly level (₱500) that needs officer review.
  await signIn(page, `e2e.dues.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Dues Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await expect(page).toHaveURL(new RegExp(`/(mfa/setup|o/${slug})`));

  await gotoAsOfficer(page, `/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Yearly", approval: "Officer review" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();
  // The first invoice is the full yearly dues only in an anniversary-year org (MEM-03-5 pro-rates calendar years).
  await setAnniversaryYear(page, slug);

  // Owner invites the treasurer.
  await gotoAsOfficer(page, `/o/${slug}/settings`);
  await page.getByLabel("Email address").fill(treasurerEmail);
  await page.getByRole("radio", { name: /Treasurer/ }).check();
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("status").filter({ hasText: `Invitation queued for ${treasurerEmail}` })).toBeVisible();

  // The future member applies (signed out) with the email they will sign in with.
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

  // Owner approves: the member is pending payment with a first open invoice.
  await gotoAsOfficer(page, `/o/${slug}/applications`);
  await page.getByRole("button", { name: `Approve ${member.name}` }).click();
  const approve = page.getByRole("alertdialog", { name: `Approve ${member.name}?` });
  await approve.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: `${member.name} approved as member` })).toBeVisible();

  // Member: signs in, sends a GCash proof for the open invoice.
  const memberSide = await newPage(browser);
  const memberPage = memberSide.page;
  await signIn(memberPage, member.email);
  await memberPage.goto("/invoices");
  await expect(memberPage.getByText("₱500.00").first()).toBeVisible();
  const invoiceNo = (await memberPage.getByText(/INV-\d{5}/).first().innerText()).match(/INV-\d{5}/)?.[0];
  expect(invoiceNo).toBeDefined();

  await memberPage.getByRole("radio", { name: "GCash" }).check();
  await memberPage.getByLabel("Reference number").fill(reference);
  await memberPage.getByLabel("Choose screenshot or file").setInputFiles({ name: "gcash.png", mimeType: "image/png", buffer: PNG_PROOF });
  // MEM-06-4: the chosen file is previewed before sending.
  await expect(memberPage.getByRole("group", { name: `Selected proof for invoice ${invoiceNo}` })).toContainText("gcash.png");
  await memberPage.getByRole("button", { name: `Send proof for ${invoiceNo}` }).click();
  const pendingStatus = memberPage.getByRole("listitem", { name: `Invoice ${invoiceNo}` }).getByRole("status");
  await expect(pendingStatus).toContainText(`GCash · Ref ${reference}`);
  await expect(pendingStatus).toContainText("Waiting for review");

  // A member cannot open the officers' payments queue. (The page streams behind loading.tsx, so
  // Next sends the 403 page with HTTP 200; what matters is that no queue data is rendered.)
  await memberPage.goto(`/o/${slug}/payments`);
  await expect(memberPage.getByRole("heading", { name: "403 · Access denied" })).toBeVisible();
  await expect(memberPage.locator("body")).not.toContainText(reference);

  // Treasurer: signs in (the invite makes them an officer), sets up 2FA, confirms the proof.
  const treasurerSide = await newPage(browser);
  const treasurer = treasurerSide.page;
  await signIn(treasurer, treasurerEmail);
  await gotoAsOfficer(treasurer, `/o/${slug}/payments`);

  const queueItem = treasurer.getByRole("listitem").filter({ hasText: reference });
  await expect(queueItem).toBeVisible();
  await expect(queueItem).toContainText(member.name);
  await expect(queueItem).toContainText("GCash");
  await expect(queueItem).toContainText("₱500.00");
  await expect(queueItem.getByRole("img")).toBeVisible(); // the proof, through a short-lived signed link
  const proofSrc = await queueItem.getByRole("img").getAttribute("src");
  expect(proofSrc).toMatch(/\/storage\/v1\/object\/sign\/payment-proofs\/.+token=/);

  await queueItem.getByRole("button", { name: `Confirm payment for ${invoiceNo} from ${member.name}` }).click();
  const confirm = treasurer.getByRole("alertdialog", { name: `Confirm ₱500.00 from ${member.name} for ${invoiceNo}?` });
  await expect(confirm).toContainText(`Invoice ${invoiceNo} is marked paid`);
  await confirm.getByRole("button", { name: `Confirm payment for ${invoiceNo}` }).click();
  const notice = treasurer.getByRole("status").filter({ hasText: `Payment for ${invoiceNo} confirmed` });
  await expect(notice).toBeVisible();
  const receiptNo = (await notice.innerText()).match(/OR-\d{5}/)?.[0];
  expect(receiptNo).toBeDefined();

  // The member is active now (read as the member, RLS applying).
  const [membership] = await selectAsUser<{ status: string; expires_on: string | null }>(
    memberSide.context,
    `members?select=status,expires_on&email=eq.${encodeURIComponent(member.email)}`,
  );
  expect(membership.status).toBe("active");
  expect(membership.expires_on).not.toBeNull();

  // Member: downloads the receipt PDF from "Paid and waived".
  await memberPage.goto("/invoices");
  const receiptLink = memberPage.getByRole("link", { name: new RegExp(`Receipt ${receiptNo}`) });
  await expect(receiptLink).toBeVisible();
  const downloadStarted = memberPage.waitForEvent("download");
  await receiptLink.click();
  const download = await downloadStarted;
  expect(download.suggestedFilename()).toMatch(new RegExp(`${receiptNo}.*\\.pdf$`, "i"));
  const pdf = await readFile((await download.path())!);
  expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  const text = pdf.toString("latin1");
  expect(text).toContain(receiptNo!);
  expect(text).toContain(invoiceNo!);
  expect(text).toContain("500.00");
  expect(text).toContain(reference);

  await memberSide.context.close();
  await treasurerSide.context.close();
});
