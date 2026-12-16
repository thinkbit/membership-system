import { expect, test } from "@playwright/test";

import { signIn } from "./helpers";

/*
 * MEM-02 main flow: a member signs in with an email code, reaches the member dashboard, and gets
 * the 403 page on officer pages, both an org officer page and the platform admin area (HTTP 403).
 *
 * Uses the fake seed data (`npm run db:reset`): alumni.member@example.com is a claimed member of
 * "Sample Alumni Association" (sample-alumni) without an officer role. Needs
 * ALLOWED_EMAIL_DOMAIN to include example.com (the local default).
 */
const MEMBER_EMAIL = "alumni.member@example.com";
const ORG_SLUG = "sample-alumni";

test("member signs in with an email code, sees the dashboard and gets 403 on officer pages", async ({ page }) => {
  const domains = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",").map((d) => d.trim().toLowerCase());
  test.skip(!domains.includes("example.com"), "The seeded member uses @example.com; allow that domain locally.");

  await signIn(page, MEMBER_EMAIL);

  // Member dashboard with the seeded membership.
  await expect(page).toHaveURL(/\/$/);
  const memberships = page.getByRole("region", { name: "Your memberships" });
  await expect(memberships).toBeVisible();
  await expect(memberships.getByRole("link", { name: "Sample Alumni Association" })).toBeVisible();

  // An org officer page: the member belongs to the org but is not an officer.
  // Officer pages under /o/<slug> stream behind o/[slug]/loading.tsx, so Next sends their 403 page
  // with HTTP 200 (see dues-payments.spec.ts); the platform admin area below is refused by the proxy
  // before rendering, so it is a real HTTP 403.
  const settings = await page.goto(`/o/${ORG_SLUG}/settings`);
  expect(settings?.ok()).toBe(true);
  await expect(page.getByRole("heading", { level: 1, name: "403 · Access denied" })).toBeVisible();
  // Never asked for officer 2FA: members have no officer role.
  await expect(page).not.toHaveURL(/\/mfa\//);

  // The platform admin area.
  const admin = await page.goto("/admin/members");
  expect(admin?.status()).toBe(403);
  await expect(page.getByRole("heading", { level: 1, name: "403 · Access denied" })).toBeVisible();

  // The org dashboard is for officers: the member is sent to their own member dashboard.
  await page.goto(`/o/${ORG_SLUG}/dashboard`);
  await expect(page).toHaveURL(/\/$/);
});
