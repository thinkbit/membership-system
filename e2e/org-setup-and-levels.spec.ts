import { expect, test } from "@playwright/test";

import { selectAsUser, signIn } from "./helpers";
import {
  DOMAIN,
  PNG_1PX,
  createLevel,
  gotoAsOfficer,
  handleMfa,
  newActor,
  newVisitor,
  passMfa,
  runId,
  type Actor,
} from "./journey-helpers";

/*
 * JOURNEYS.md, journey 1: "Club owner sets up the org, branding and levels" (MEM-02, MEM-01,
 * MEM-03, MEM-09). One test per journey step, run in order; a failing step stops the steps after it.
 *
 * The app asks an officer for 2FA as soon as they create an org, so Ana sets up her authenticator
 * in step 2 (she cannot reach the wizard otherwise); step 5 then checks that a new session of hers
 * reaches officer pages only after the 2FA code.
 * Fake data only: the JOURNEYS.md cast with a run suffix, a fresh org per run.
 */

const run = runId();
const org = { name: `Batch 2010 Alumni Club ${run}`, slug: `batch-2010-alumni-${run}` };
const anaEmail = `ana.owner.${run}@${DOMAIN}`;
const benEmail = `ben.treasurer.${run}@${DOMAIN}`;
const BRAND = { hex: "#0f766e", rgb: "rgb(15, 118, 110)" };

test.describe.configure({ mode: "serial" });

test.describe("@journey 1. Club owner sets up the org, branding and levels", () => {
  let ana: Actor;
  let ben: Actor;

  test.beforeAll(async ({ browser }) => {
    ana = await newActor(browser, anaEmail);
    ben = await newActor(browser, benEmail);
  });

  test.afterAll(async () => {
    await ana?.context.close();
    await ben?.context.close();
  });

  test("Step 1: Ana signs in with her email and the 6-digit code; a profile exists for her", async () => {
    await signIn(ana.page, ana.email);
    const profiles = await selectAsUser<{ email: string }>(ana.context, `profiles?select=email&email=eq.${encodeURIComponent(ana.email)}`);
    expect(profiles).toEqual([{ email: ana.email }]);
  });

  test("Step 2: she creates the organization and lands on it as the owner", async () => {
    await ana.page.goto("/o/new");
    await ana.page.getByLabel("Organization name").fill(org.name);
    await ana.page.getByLabel("Web address").fill(org.slug);
    await ana.page.getByRole("button", { name: "Create organization" }).click();
    await handleMfa(ana);
    await expect(ana.page).toHaveURL(new RegExp(`/o/${org.slug}(/|$)`));

    const [row] = await selectAsUser<{ id: string }>(ana.context, `organizations?select=id&slug=eq.${org.slug}`);
    const roles = await selectAsUser<{ role: string }>(ana.context, `org_roles?select=role&org_id=eq.${row.id}`);
    expect(roles).toEqual([{ role: "owner" }]);
  });

  test("Step 3: the wizard saves a logo, brand colour, calendar year and 30 grace days; the header shows them", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/setup`);
    await ana.page.goto(`/o/${org.slug}/setup?step=2`);
    await ana.page.getByLabel("Logo").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_1PX });
    await ana.page.getByLabel("Brand colour", { exact: true }).fill(BRAND.hex);
    await ana.page.getByRole("button", { name: "Save and continue" }).click();

    await expect(ana.page).toHaveURL(new RegExp(`/o/${org.slug}/setup\\?step=3`));
    await ana.page.getByRole("radio", { name: /^Calendar/ }).check();
    await ana.page.getByLabel("Grace period (days)").fill("30");
    await ana.page.getByRole("button", { name: "Save and continue" }).click();
    await expect(ana.page).toHaveURL(new RegExp(`/o/${org.slug}/setup\\?step=4`));

    const banner = ana.page.getByTestId("org-banner");
    await expect(banner.getByRole("img", { name: `${org.name} logo` })).toBeVisible();
    await expect(banner).toHaveCSS("background-color", BRAND.rgb);

    const [saved] = await selectAsUser<{ settings: Record<string, unknown> }>(ana.context, `organizations?select=settings&slug=eq.${org.slug}`);
    expect(saved.settings).toMatchObject({ membership_year: "calendar", grace_days: 30 });
  });

  test("Step 4: she invites Ben as treasurer; one queued invite shows in the outbox viewer", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/setup`);
    await ana.page.goto(`/o/${org.slug}/setup?step=4`);
    await ana.page.getByLabel("Email address").fill(ben.email);
    await ana.page.getByRole("radio", { name: /^Treasurer/ }).check();
    await ana.page.getByRole("button", { name: "Send invitation" }).click();
    await expect(ana.page.getByText(`Invitation queued for ${ben.email}`)).toBeVisible();
    await ana.page.getByRole("link", { name: "Finish setup" }).click();
    await expect(ana.page).toHaveURL(new RegExp(`/o/${org.slug}/dashboard$`));

    await gotoAsOfficer(ana, `/o/${org.slug}/outbox`);
    const rows = ana.page.getByRole("row").filter({ hasText: ben.email });
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Officer invitation");
    await expect(rows).toContainText(/Queued/);
  });

  test("Step 5: officer pages open only after 2FA", async ({ browser }) => {
    // A second browser of Ana's: signed in with the email code only (aal1).
    const second: Actor = { ...(await newActor(browser, ana.email)), mfaSecret: ana.mfaSecret };
    try {
      await signIn(second.page, second.email);
      await second.page.goto(`/o/${org.slug}/levels`);
      await expect(second.page).toHaveURL(/\/mfa\/verify/);
      await expect(second.page.locator("body")).not.toContainText("Regular");
      await passMfa(second);
      await second.page.goto(`/o/${org.slug}/levels`);
      await expect(second.page).toHaveURL(new RegExp(`/o/${org.slug}/levels$`));
      await expect(second.page.getByRole("heading", { level: 1 })).toBeVisible();
    } finally {
      await second.context.close();
    }
  });

  test("Step 6: she creates Regular (₱1,200.00 yearly, auto) and Lifetime (₱10,000.00, review)", async () => {
    // Lifetime first, so step 7 has a real reorder to do.
    await createLevel(ana, org.slug, { name: "Lifetime", dues: "10000", period: "Once (lifetime)", approval: "Officer review" });
    await createLevel(ana, org.slug, { name: "Regular", dues: "1200", period: "Every year", approval: "Automatic" });

    await gotoAsOfficer(ana, `/o/${org.slug}/levels`);
    const table = ana.page.getByRole("table");
    await expect(table.getByRole("row").filter({ hasText: "Regular" })).toContainText("₱1,200.00");
    await expect(table.getByRole("row").filter({ hasText: "Lifetime" })).toContainText("₱10,000.00");
  });

  test("Step 7: she moves Regular first and adds descriptions", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/levels`);
    await ana.page.getByRole("table").getByRole("button", { name: "Move Regular up" }).click();
    await expect(ana.page.getByText(/Order saved: Regular is now 1 of 2/)).toBeVisible();

    for (const [level, description] of [
      ["Regular", "Graduates of batch 2010, renewed every calendar year."],
      ["Lifetime", "One payment, membership for life."],
    ]) {
      await gotoAsOfficer(ana, `/o/${org.slug}/levels`);
      await ana.page.getByRole("table").getByRole("link", { name: `Edit ${level}` }).click();
      await ana.page.getByLabel("Description (optional)").fill(description);
      await ana.page.getByRole("button", { name: /^Save/ }).click();
      await expect(ana.page).toHaveURL(new RegExp(`/o/${org.slug}/levels(\\?|$)`));
    }

    const rows = ana.page.getByRole("table").getByRole("row");
    await expect(rows.nth(1)).toContainText("Regular");
    await expect(rows.nth(2)).toContainText("Lifetime");
  });

  test("Step 8: a signed-out visitor sees the public page, then both levels in order on the join page", async ({ browser }) => {
    const visitor = await newVisitor(browser);
    try {
      const page = visitor.page;
      await page.goto(`/o/${org.slug}`);
      await expect(page.getByRole("heading", { level: 1, name: org.name })).toBeVisible();
      await expect(page.getByTestId("org-banner").getByRole("img", { name: `${org.name} logo` })).toBeVisible();
      const joinLink = page.getByRole("link", { name: `Join ${org.name}` });
      await expect(joinLink).toBeVisible();

      await page.goto(`/o/${org.slug}/join`);
      const levels = page.getByRole("radio");
      await expect(levels).toHaveCount(2);
      await expect(levels.nth(0)).toHaveAccessibleName(/Regular/);
      await expect(levels.nth(1)).toHaveAccessibleName(/Lifetime/);
      await expect(page.locator("body")).toContainText("₱1,200.00");
      await expect(page.locator("body")).toContainText("₱10,000.00");
    } finally {
      await visitor.context.close();
    }
  });

  test("Step 9: Ben signs in, sees the org as treasurer, and cannot open settings or edit levels", async () => {
    await signIn(ben.page, ben.email);
    await gotoAsOfficer(ben, `/o/${org.slug}/dashboard`);

    await ben.page.getByRole("button", { name: /Switch organization/ }).click();
    const item = ben.page.getByRole("menuitem").filter({ hasText: org.name });
    await expect(item).toContainText("Treasurer");
    await ben.page.keyboard.press("Escape");

    for (const path of [`/o/${org.slug}/settings`, `/o/${org.slug}/levels/new`]) {
      await ben.page.goto(path);
      await expect(ben.page.getByRole("heading", { name: "403 · Access denied" })).toBeVisible();
    }
    await ben.page.goto(`/o/${org.slug}/levels`);
    await expect(ben.page.getByRole("link", { name: /^Edit / })).toHaveCount(0);
    await expect(ben.page.getByRole("button", { name: /^Move / })).toHaveCount(0);
  });
});
