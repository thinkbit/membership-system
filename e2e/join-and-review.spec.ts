import { expect, test } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, selectAsUser, signIn, setAnniversaryYear } from "./helpers";

/*
 * MEM-04 main flow, on a 375 px wide phone screen: a signed-out visitor submits the public join
 * form for a level that needs officer review, the org owner approves it from the queue, and the
 * owner then finds the new member (members list), the first invoice and the queued welcome email
 * (read through the REST API as the owner, so RLS applies; those pages are not built yet).
 * Fake data only: a fresh @example.com owner, org and applicant per run.
 */
test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

test("visitor joins at 375 px, owner approves, member + invoice + outbox email exist", async ({ page, browser }) => {
  const run = Date.now().toString(36);
  const slug = `e2e-join-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const applicant = { name: `Juana Prueba ${run}`, email: `e2e.applicant.${run}@example.com` };

  // Owner: a new org and a ₱750.00 yearly level that needs officer review.
  await signIn(page, `e2e.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Join Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));

  await page.goto(`/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Supporter", dues: "750", period: "Yearly", approval: "Officer review" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();
  // The first invoice is the full yearly dues only in an anniversary-year org (MEM-03-5 pro-rates calendar years).
  await setAnniversaryYear(page, slug);

  // Visitor (signed out, same 375 px screen): the public join form.
  const visitor = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
  const join = await visitor.newPage();
  await join.goto(`/o/${slug}/join`);
  await expect(join.getByRole("heading", { level: 1 })).toHaveText(`Join E2E Join Club ${run}`);
  // Nothing is wider than the phone screen.
  expect(await join.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);

  await join.getByRole("radio", { name: /Supporter/ }).check();
  await join.getByLabel("Full name", { exact: true }).fill(applicant.name);
  await join.getByLabel("Email address", { exact: true }).fill(applicant.email);
  await join.getByRole("checkbox", { name: /privacy notice/ }).check();
  await join.getByRole("button", { name: "Submit application" }).click();
  await expect(join.getByRole("heading", { name: "Application sent" })).toBeVisible();
  await expect(join.getByText("An officer will review your application.")).toBeVisible();
  await visitor.close();

  // Owner: approve from the queue.
  await page.goto(`/o/${slug}/applications`);
  await expect(page.getByText(applicant.email)).toBeVisible();
  await page.getByRole("button", { name: `Approve ${applicant.name}` }).click();
  // MEM-04-4: approving asks for confirmation first.
  const confirm = page.getByRole("alertdialog", { name: `Approve ${applicant.name}?` });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Approve", exact: true }).click();
  const banner = page.getByRole("status").filter({ hasText: `${applicant.name} approved as member` });
  await expect(banner).toBeVisible();
  const memberNo = (await banner.innerText()).match(/member ([A-Z]+-\d{5})/)?.[1];
  const invoiceNo = (await banner.innerText()).match(/Invoice (INV-\d{5})/)?.[1];
  expect(memberNo).toBeDefined();
  expect(invoiceNo).toBeDefined();

  // The member, in the members list.
  await page.goto(`/o/${slug}/members?q=${encodeURIComponent(applicant.email)}`);
  const row = page.getByRole("row").filter({ hasText: applicant.name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(memberNo!);
  await expect(row).toContainText(/pending payment/i);

  // The first invoice and the queued welcome email.
  const [member] = await selectAsUser<{ id: string; org_id: string }>(
    page.context(),
    `members?select=id,org_id&email=eq.${encodeURIComponent(applicant.email)}`,
  );
  expect(member).toBeDefined();
  const invoices = await selectAsUser<{ invoice_no: string; amount_centavos: number; status: string }>(
    page.context(),
    `invoices?select=invoice_no,amount_centavos,status&member_id=eq.${member.id}`,
  );
  expect(invoices).toEqual([{ invoice_no: invoiceNo, amount_centavos: 75000, status: "open" }]);

  const emails = await selectAsUser<{ template: string; status: string; payload: { member_no?: string; invoice_no?: string } }>(
    page.context(),
    `outbox?select=template,status,payload&org_id=eq.${member.org_id}&to_email=eq.${encodeURIComponent(applicant.email)}`,
  );
  expect(emails).toHaveLength(1);
  expect(emails[0]).toMatchObject({
    template: "application.approved",
    status: "queued",
    payload: { member_no: memberNo, invoice_no: invoiceNo },
  });
});
