import { expect, test } from "@playwright/test";

import { completeOfficerMfa, selectAsUser, signIn } from "./helpers";

/*
 * MEM-01-3 main flow: a user signs in, creates an org through the 4-step setup wizard (details,
 * branding, membership year, officers) and lands on the org dashboard at /o/[slug]/dashboard.
 * The public landing page /o/[slug] then shows the new name to a signed-out visitor.
 * Fake data only: a fresh @example.com user and a fresh org per run.
 */
test("a signed-in user creates an org through the wizard and sees its dashboard", async ({ page, browser, context }) => {
  const run = Date.now().toString(36);
  const slug = `e2e-onboard-${run}`;
  const name = `E2E Onboarding Club ${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

  await signIn(page, `e2e.onboard.${run}@${domain}`);

  // Step 1: details. The web address is suggested from the name.
  await page.goto("/o/new");
  await expect(page.getByText("Step 1 of 4")).toBeVisible();
  await page.getByLabel("Organization name").fill(name);
  await expect(page.getByLabel("Web address")).toHaveValue(`e2e-onboarding-club-${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: "Create organization" }).click();

  // The creator is the owner, so two-step verification comes first, then the wizard continues.
  await completeOfficerMfa(page);
  if (!new URL(page.url()).pathname.endsWith("/setup")) await page.goto(`/o/${slug}/setup?step=2`);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}/setup`));

  // Step 2: branding.
  await expect(page.getByText("Step 2 of 4")).toBeVisible();
  await page.getByLabel("Brand colour", { exact: true }).fill("#0f766e");
  await page.getByRole("button", { name: "Save and continue" }).click();

  // Step 3: membership year and grace period.
  await expect(page).toHaveURL(new RegExp(`/o/${slug}/setup\\?step=3`));
  await page.getByRole("radio", { name: /^Anniversary/ }).check();
  await page.getByLabel("Grace period (days)").fill("15");
  await page.getByRole("button", { name: "Save and continue" }).click();

  // Step 4: invite a treasurer, then finish.
  await expect(page).toHaveURL(new RegExp(`/o/${slug}/setup\\?step=4`));
  const invitee = `e2e.onboard.treasurer.${run}@${domain}`;
  await page.getByLabel("Email address").fill(invitee);
  await page.getByRole("radio", { name: /^Treasurer/ }).check();
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByText(`Invitation queued for ${invitee}`)).toBeVisible();
  await page.getByRole("link", { name: "Finish setup" }).click();

  // The org dashboard, with the org header.
  await expect(page).toHaveURL(new RegExp(`/o/${slug}/dashboard$`));
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.getByTestId("org-banner")).toContainText(name);

  // Saved through RLS as the owner: settings and branding from the wizard, plan untouched.
  const [org] = await selectAsUser<{ primary_color: string; settings: Record<string, unknown> }>(
    context,
    `organizations?slug=eq.${slug}&select=primary_color,settings`,
  );
  expect(org.primary_color).toBe("#0f766e");
  expect(org.settings).toMatchObject({ membership_year: "anniversary", grace_days: 15, plan: "free" });

  // The public landing page shows the org to a signed-out visitor.
  const visitor = await browser.newContext();
  const landing = await visitor.newPage();
  await landing.goto(`/o/${slug}`);
  await expect(landing.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(landing.getByRole("link", { name: `Join ${name}` })).toHaveAttribute("href", `/apply/${slug}`);
  await visitor.close();
});
