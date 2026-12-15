import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { readSetupKey, signIn, totpCode } from "./helpers";

/*
 * MEM-02-4 "Done when": axe reports no critical or serious issues on the sign-in, code entry,
 * 2FA setup and 2FA challenge pages, on a 375 px phone and on a 1440 px desktop.
 *
 * Each viewport uses a fresh @example.com user who creates an org, so they become an owner and
 * must set up two-step verification; signing in again then shows the 2FA challenge. Error states
 * (wrong codes) are checked too, because the error alert is where a contrast issue was found.
 * The full axe results for every state are attached to the test report (axe-<state>.json).
 */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);

/** Runs axe on the current page and fails on any critical or serious violation. */
async function expectNoSeriousAxeIssues(page: Page, testInfo: TestInfo, state: string) {
  // Check the settled page, not a frame in the middle of a change: Next streams <title> in after
  // the body, and buttons fade back from disabled:opacity-50 after a form action (transition-all).
  await page.waitForLoadState("load");
  await page.waitForFunction(() => document.title.trim().length > 0);
  await expect(page.locator("button:disabled")).toHaveCount(0);
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));

  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  await testInfo.attach(`axe-${state}.json`, { body: JSON.stringify(results, null, 2), contentType: "application/json" });

  const blocking = results.violations.filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ""));
  const other = results.violations.length - blocking.length;
  console.log(
    `[axe] ${page.viewportSize()?.width ?? "?"}px | ${state}: ${blocking.length} critical/serious, ${other} minor/moderate, ${results.passes.length} rules passed`,
  );
  expect(
    blocking.map((violation) => ({
      rule: violation.id,
      impact: violation.impact,
      help: violation.help,
      targets: violation.nodes.map((node) => node.target.join(" ")),
    })),
    `axe critical/serious issues on "${state}"`,
  ).toEqual([]);
}

/** Waits for the next 30-second TOTP window so a code is never reused (Supabase rejects reuse). */
async function waitForNextTotpWindow(page: Page) {
  await page.waitForTimeout(30_000 - (Date.now() % 30_000) + 500);
}

const VIEWPORTS = [
  { name: "375px", use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } },
  { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
];

for (const viewport of VIEWPORTS) {
  test.describe(`at ${viewport.name}`, () => {
    test.use(viewport.use);

    test("sign-in, code entry, 2FA setup and 2FA challenge have no critical or serious axe issues", async ({
      page,
      context,
    }, testInfo) => {
      test.setTimeout(180_000);
      const run = `${Date.now().toString(36)}${viewport.name.replace(/\W/g, "")}`;
      const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
      const email = `e2e.a11y.${run}@${domain}`;
      const slug = `e2e-a11y-${run}`;

      // Sign-in page.
      await page.goto("/login");
      await expect(page.getByLabel("Email address")).toBeVisible();
      await expectNoSeriousAxeIssues(page, testInfo, "sign-in");

      // Code entry page, then the same page after a wrong code.
      await page.getByLabel("Email address").fill(email);
      await page.getByRole("button", { name: "Email me a sign-in code" }).click();
      await expect(page.getByLabel("6-digit code")).toBeVisible();
      await expectNoSeriousAxeIssues(page, testInfo, "code-entry");

      await page.getByLabel("6-digit code").fill("000000");
      await page.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(page.getByRole("alert")).toBeVisible();
      await expectNoSeriousAxeIssues(page, testInfo, "code-entry-wrong-code");

      // Sign in for real and create an org: the new owner is sent to 2FA setup.
      await signIn(page, email);
      await page.goto("/o/new");
      await page.getByLabel("Organization name").fill(`E2E A11y Club ${run}`);
      await page.getByLabel("Web address").fill(slug);
      await page.getByRole("button", { name: /create/i }).click();
      await expect(page).toHaveURL(/\/mfa\/setup/);
      await expect(page.getByRole("button", { name: "Set up authenticator app" })).toBeVisible();
      await expectNoSeriousAxeIssues(page, testInfo, "2fa-setup-start");

      // QR code + setup key, then a wrong code, then the right one.
      await page.getByRole("button", { name: "Set up authenticator app" }).click();
      await expect(page.getByRole("heading", { name: /Step 1 of 2/ })).toBeVisible();
      await expectNoSeriousAxeIssues(page, testInfo, "2fa-setup-qr");

      const secret = await readSetupKey(page);
      const wrong = totpCode(secret) === "000000" ? "111111" : "000000";
      await page.getByLabel("Authenticator code").fill(wrong);
      await page.getByRole("button", { name: "Turn on two-step verification" }).click();
      await expect(page.getByRole("alert")).toBeVisible();
      await expectNoSeriousAxeIssues(page, testInfo, "2fa-setup-wrong-code");

      await page.getByLabel("Authenticator code").fill(totpCode(secret));
      await page.getByRole("button", { name: "Turn on two-step verification" }).click();
      await expect(page).not.toHaveURL(/\/mfa\//);

      // Sign in again: the enrolled officer gets the 2FA challenge.
      await context.clearCookies();
      await signIn(page, email);
      await page.goto(`/mfa/verify?next=${encodeURIComponent(`/o/${slug}/dashboard`)}`);
      await expect(page).toHaveURL(/\/mfa\/verify/);
      await expect(page.getByLabel("Authenticator code")).toBeVisible();
      await expectNoSeriousAxeIssues(page, testInfo, "2fa-challenge");

      await page.getByLabel("Authenticator code").fill(wrong === totpCode(secret) ? "222222" : wrong);
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByRole("alert")).toBeVisible();
      await expectNoSeriousAxeIssues(page, testInfo, "2fa-challenge-wrong-code");

      await waitForNextTotpWindow(page);
      await page.getByLabel("Authenticator code").fill(totpCode(secret));
      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page).toHaveURL(new RegExp(`/o/${slug}/dashboard`));
    });
  });
}
