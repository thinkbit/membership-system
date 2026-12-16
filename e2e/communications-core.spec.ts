import { expect, test, type Page } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, rpcAsUser, selectAsUser, signIn } from "./helpers";

/*
 * MEM-09-1 main flow: an owner creates an email template (one with {{tin}} is refused), queues it
 * for a member, and reads it in the outbox with the merge fields filled in (amount as ₱1,500.00).
 * The member is added with import_members() over the REST API as the owner (RLS applying).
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

test("owner creates a template, queues it for a member and reads it in the outbox", async ({ page }) => {
  const run = Date.now().toString(36);
  const slug = `e2e-mem09c-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const memberName = `Mira Prueba ${run}`;
  const memberEmail = `mem09.core.member.${run}@${domain}`;

  await signIn(page, `mem09.core.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Comms Club ${run}`);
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
    p_rows: [{ full_name: memberName, email: memberEmail, level_id: level.id, status: "active", joined_on: "2026-01-01", expires_on: "2026-12-31" }],
  });

  // Empty list, then a template with {{tin}} is refused with a message.
  await gotoAsOfficer(page, `/o/${slug}/templates`);
  await expect(page.getByRole("heading", { name: "No email templates yet" })).toBeVisible();
  await page.getByRole("link", { name: "Create template" }).click();
  await page.getByLabel("Template name").fill("Dues reminder");
  await page.getByLabel("Subject").fill("Your {{level}} dues");
  await page.getByLabel("Email text").fill("Hi {{name}}, your TIN is {{tin}}.");
  await page.getByRole("button", { name: "Create template" }).click();
  // The field error comes from the server (the live preview warns while typing, too).
  await expect(page.locator("#body-error")).toHaveText(/^Unknown merge field \{\{tin\}\}\./);

  await page.getByLabel("Email text").fill("Hi {{name}}, please pay {{amount}} before {{expiry}}.");
  await expect(page.getByRole("region", { name: "Preview of the email" })).toContainText("Hi Ana Sample, please pay ₱1,500.00");
  await page.getByRole("button", { name: "Create template" }).click();
  await expect(page.getByText("Template created.")).toBeVisible();

  // Queue it for the member.
  await page.getByRole("link", { name: "Dues reminder" }).click();
  const picker = page.getByLabel("Member", { exact: true });
  const memberId = await picker.locator("option", { hasText: memberName }).getAttribute("value");
  await picker.selectOption(memberId!);
  await page.getByRole("button", { name: "Queue email" }).click();
  await expect(page.getByText("Email queued in the outbox.")).toBeVisible();

  // Outbox: recipient, template, status and time; the preview has the merge fields filled in.
  await page.goto(`/o/${slug}/outbox`);
  await expect(page.getByText("These emails are simulated and never sent.")).toBeVisible();
  const table = page.getByRole("table", { name: "Emails in the outbox" });
  await expect(table).toContainText(memberEmail);
  await expect(table).toContainText("Email template: Dues reminder");
  await expect(table).toContainText("Queued (simulated)");
  await table.getByRole("link", { name: "Your Regular dues" }).click();
  const preview = page.getByRole("region", { name: "Email preview" });
  await expect(preview).toContainText(`Hi ${memberName}, please pay ₱1,500.00 before 31 Dec 2026.`);
  await expect(preview).toContainText(memberEmail);
});
