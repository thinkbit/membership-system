import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";

import { completeOfficerMfa, signIn } from "./helpers";

/*
 * MEM-01-4 "Done when" (Organizations & onboarding: Polish):
 *   - axe reports no critical or serious issues on the wizard, settings page, org switcher and
 *     public landing page, including their error states;
 *   - at 375 px and 1440 px those pages fit without sideways scrolling or clipped buttons;
 *   - every wizard and settings field has a visible label, and the wizard can be completed by
 *     keyboard alone with a visible focus indicator;
 *   - the org switcher opens, changes org and closes by keyboard, and its button names the
 *     current org for screen readers;
 *   - errors use plain wording ("This web address is already taken").
 * Fake data only: a fresh @example.com user and fresh orgs per viewport.
 */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);

const VIEWPORTS = [
  { name: "375px", use: { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } },
  { name: "1440px", use: { viewport: { width: 1440, height: 900 } } },
];

/** Runs axe on the settled page (or one region) and fails on any critical or serious violation. */
async function expectNoSeriousAxeIssues(page: Page, testInfo: TestInfo, state: string, include?: string) {
  await page.waitForLoadState("load");
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
  let builder = new AxeBuilder({ page }).withTags(AXE_TAGS);
  if (include) builder = builder.include(include);
  const results = await builder.analyze();
  const blocking = results.violations.filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ""));
  if (blocking.length > 0) {
    await testInfo.attach(`axe-${state}.json`, { body: JSON.stringify(blocking, null, 2), contentType: "application/json" });
  }
  expect(
    blocking.map((violation) => ({ rule: violation.id, impact: violation.impact, targets: violation.nodes.map((n) => n.target.join(" ")) })),
    `axe critical/serious issues on "${state}"`,
  ).toEqual([]);
}

/** No sideways page scroll, and every visible button and link-button is fully inside the viewport. */
async function expectFits(page: Page, state: string) {
  const width = page.viewportSize()!.width;
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${state}: no sideways page scroll`).toBeLessThanOrEqual(1);
  const clipped = await page.evaluate((viewportWidth) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>("main button, main a[data-slot=button], header button")) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.height === 0) continue;
      const clippedByViewport = box.left < -1 || box.right > viewportWidth + 1;
      const clippedText = el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== "visible";
      if (clippedByViewport || clippedText) out.push((el.innerText || el.getAttribute("aria-label") || el.tagName).trim());
    }
    return out;
  }, width);
  expect(clipped, `${state}: buttons fit and are not cut off`).toEqual([]);
}

/** Every form control in main has a visible label (its own <label>, or the legend of its fieldset). */
async function expectVisibleLabels(page: Page, state: string) {
  const unlabelled = await page.evaluate(() => {
    const out: string[] = [];
    const visible = (el: Element | null) => {
      if (!el) return false;
      const box = (el as HTMLElement).getBoundingClientRect();
      const style = getComputedStyle(el);
      return box.width > 1 && box.height > 1 && style.visibility !== "hidden" && !el.closest(".sr-only");
    };
    for (const control of document.querySelectorAll<HTMLInputElement>("main input, main select, main textarea")) {
      if (control.type === "hidden" || !visible(control)) continue;
      const label = control.labels?.[0] ?? null;
      const legend = control.closest("fieldset")?.querySelector("legend") ?? null;
      const ok = (label && visible(label) && label.innerText.trim()) || (control.type === "color" && control.getAttribute("aria-label"));
      if (!ok || ((control.type === "radio") && !(legend && visible(legend)))) out.push(control.name || control.id || control.type);
    }
    return out;
  });
  expect(unlabelled, `${state}: every field has a visible label`).toEqual([]);
}

/** The focused element (or the label that styles a focused radio) shows a focus ring or outline. */
async function expectVisibleFocus(page: Page, state: string) {
  const shown = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return false;
    const indicator = (node: Element | null) => {
      if (!node) return false;
      const style = getComputedStyle(node);
      return (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0) || (style.boxShadow !== "none" && style.boxShadow !== "");
    };
    return indicator(el) || indicator(el.closest("label"));
  });
  expect(shown, `${state}: focus is visible on ${await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 120))}`).toBe(true);
}

/** Presses Tab until `target` has focus (max 40 presses), checking the focus ring on the way there. */
async function tabTo(page: Page, target: Locator, state: string) {
  for (let i = 0; i < 40; i += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((el) => el === document.activeElement)) {
      await expectVisibleFocus(page, state);
      return;
    }
  }
  throw new Error(`${state}: could not reach the control with Tab`);
}

/** All checks for one page state. */
async function checkState(page: Page, testInfo: TestInfo, state: string) {
  await expectNoSeriousAxeIssues(page, testInfo, state);
  await expectFits(page, state);
  await expectVisibleLabels(page, state);
}

for (const viewport of VIEWPORTS) {
  test.describe(`at ${viewport.name}`, () => {
    test.use(viewport.use);

    test("wizard, settings, org switcher and public page are accessible and usable by keyboard", async ({ page, browser }, testInfo) => {
      const run = `${Date.now().toString(36)}${viewport.name.replace(/\D/g, "")}`;
      const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
      const slugA = `e2e-a11y-a-${run}`;
      const slugB = `e2e-a11y-b-${run}`;
      const nameA = `E2E Polish Alpha ${run}`;
      const nameB = `E2E Polish Beta ${run}`;

      await signIn(page, `e2e.a11y.owner.${run}@${domain}`);

      // ---- Wizard step 1, by keyboard only: empty submit shows plain errors, then create org A.
      await page.goto("/o/new");
      await checkState(page, testInfo, "wizard step 1");
      const name = page.getByLabel("Organization name");
      const address = page.getByLabel("Web address");
      await tabTo(page, page.getByRole("button", { name: "Create organization" }), "step 1 submit");
      await page.keyboard.press("Enter");
      await expect(page.getByText("Enter the organization name.")).toBeVisible();
      await checkState(page, testInfo, "wizard step 1 errors");

      await tabTo(page, name, "step 1 name");
      await page.keyboard.type(nameA);
      await tabTo(page, address, "step 1 web address");
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type(slugA);
      await page.keyboard.press("Enter");
      // The owner sets up two-step verification first (MEM-02), then the wizard continues.
      await expect(
        page.getByRole("heading", { level: 1, name: /^(Set up two-step verification|Set up your organization)$/ }),
      ).toBeVisible();
      await completeOfficerMfa(page);
      if (!new URL(page.url()).pathname.endsWith("/setup")) await page.goto(`/o/${slugA}/setup?step=2`);

      // ---- Step 2: branding. A bad colour shows a field error; then a good one, by keyboard.
      await expect(page.getByText("Step 2 of 4")).toBeVisible();
      await checkState(page, testInfo, "wizard step 2");
      const colour = page.getByLabel("Brand colour", { exact: true });
      await tabTo(page, colour, "step 2 colour");
      await page.keyboard.type("blue");
      await page.keyboard.press("Enter");
      await expect(page.getByText("Use a 6-digit hex colour like")).toBeVisible();
      await checkState(page, testInfo, "wizard step 2 errors");
      await colour.focus();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type("#0f766e");
      await tabTo(page, page.getByRole("button", { name: "Save and continue" }), "step 2 submit");
      await page.keyboard.press("Enter");

      // ---- Step 3: membership year (radios by arrow keys) and grace days.
      await expect(page).toHaveURL(/setup\?step=3/);
      await checkState(page, testInfo, "wizard step 3");
      await tabTo(page, page.getByRole("radio", { name: /^Calendar year/ }), "step 3 year");
      await page.keyboard.press("ArrowRight");
      await expect(page.getByRole("radio", { name: /^Anniversary/ })).toBeChecked();
      await expectVisibleFocus(page, "step 3 year after arrow");
      const grace = page.getByLabel("Grace period (days)");
      await tabTo(page, grace, "step 3 grace days");
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type("400");
      await page.keyboard.press("Enter");
      await expect(page.getByText("Grace period can be at most 365 days.")).toBeVisible();
      await checkState(page, testInfo, "wizard step 3 errors");
      await grace.focus();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type("15");
      await page.keyboard.press("Enter");

      // ---- Step 4: officer invite; a bad email shows a plain error, then finish by keyboard.
      await expect(page).toHaveURL(/setup\?step=4/);
      await checkState(page, testInfo, "wizard step 4");
      const email = page.getByLabel("Email address");
      await tabTo(page, email, "step 4 email");
      await page.keyboard.type("not-an-email");
      await page.keyboard.press("Enter");
      await expect(page.getByText("Enter a valid email address.")).toBeVisible();
      await checkState(page, testInfo, "wizard step 4 errors");
      await email.focus();
      await page.keyboard.press("ControlOrMeta+A");
      await page.keyboard.type(`e2e.a11y.treasurer.${run}@${domain}`);
      await page.keyboard.press("Enter");
      await expect(page.getByText(/Invitation queued for/)).toBeVisible();
      await checkState(page, testInfo, "wizard step 4 invited");
      await tabTo(page, page.getByRole("link", { name: "Finish setup" }), "step 4 finish");
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/o/${slugA}/dashboard$`));

      // ---- Plain wording: a taken web address. Then org B, for the switcher.
      await page.goto("/o/new");
      await page.getByLabel("Organization name").fill(nameB);
      await page.getByLabel("Web address").fill(slugA);
      await page.getByRole("button", { name: "Create organization" }).click();
      await expect(page.getByText("This web address is already taken. Choose another one.")).toBeVisible();
      await checkState(page, testInfo, "wizard step 1 taken");
      await page.getByLabel("Web address").fill(slugB);
      await page.getByRole("button", { name: "Create organization" }).click();
      await expect(page).toHaveURL(new RegExp(`/o/${slugB}/setup`));

      // ---- Settings page, with field errors.
      await page.goto(`/o/${slugA}/settings`);
      await checkState(page, testInfo, "settings");
      const branding = page.locator("form", { has: page.getByLabel("Organization name") });
      await branding.getByLabel("Organization name").fill(" ");
      await branding.getByLabel("Brand colour", { exact: true }).fill("#12");
      await branding.getByRole("button", { name: "Save changes" }).click();
      await expect(branding.getByText("Enter the organization name.")).toBeVisible();
      await checkState(page, testInfo, "settings errors");

      // ---- Org switcher: the button names the current org; open, change and close by keyboard.
      const switcher = page.getByRole("button", { name: `Switch organization, current: ${nameA}` });
      await expect(switcher).toBeVisible();
      await expectFits(page, "switcher closed");
      await switcher.focus();
      await expectVisibleFocus(page, "switcher button");
      await page.keyboard.press("Enter");
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      await expect(menu.getByRole("menuitem", { name: new RegExp(`${nameA}.*current organization`) })).toBeVisible();
      await expectNoSeriousAxeIssues(page, testInfo, "switcher open");
      await expectFits(page, "switcher open");
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(switcher).toBeFocused();

      await page.keyboard.press("Enter");
      await expect(menu).toBeVisible();
      const target = menu.getByRole("menuitem", { name: new RegExp(nameB) });
      for (let i = 0; i < 5 && !(await target.evaluate((el) => el === document.activeElement)); i += 1) {
        await page.keyboard.press("ArrowDown");
      }
      await expect(target).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/o/${slugB}/dashboard$`));
      await expect(page.getByRole("button", { name: `Switch organization, current: ${nameB}` })).toBeVisible();

      // ---- Public landing page, signed out.
      const visitor = await browser.newContext(viewport.use);
      const landing = await visitor.newPage();
      await landing.goto(`/o/${slugA}`);
      await expect(landing.getByRole("heading", { level: 1, name: nameA })).toBeVisible();
      await expectNoSeriousAxeIssues(landing, testInfo, "public landing page");
      await expectFits(landing, "public landing page");
      await visitor.close();
    });
  });
}
