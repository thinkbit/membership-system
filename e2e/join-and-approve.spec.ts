import { expect, test } from "@playwright/test";

import { selectAsUser, signIn } from "./helpers";
import {
  DOMAIN,
  PHONE,
  approveApplication,
  createLevel,
  createOrg,
  gotoAsOfficer,
  inviteOfficer,
  newActor,
  newVisitor,
  runId,
  type Actor,
} from "./journey-helpers";

/*
 * JOURNEYS.md, journey 2: "Member joins from a phone and is approved" (MEM-04, MEM-03, MEM-05,
 * MEM-06, MEM-09, MEM-02). One test per journey step, run in order.
 *
 * Set-up (not a journey step): Ana creates the club with the two levels of journey 1 and invites
 * Ben as treasurer. Fake data only: the JOURNEYS.md cast with a run suffix, a fresh org per run.
 */

const run = runId();
const org = { name: `Batch 2010 Alumni Club ${run}`, slug: `batch-2010-alumni-${run}` };
const carla = { name: `Carla Santos ${run}`, email: `carla.member.${run}@${DOMAIN}` };

test.describe.configure({ mode: "serial" });

test.describe("@journey 2. Member joins from a phone and is approved", () => {
  let ana: Actor;
  let ben: Actor;
  let carlaPhone: Awaited<ReturnType<typeof newVisitor>>;
  let memberNo = "";
  let invoiceNo = "";
  let orgId = "";

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(180_000);
    ana = await newActor(browser, `ana.owner.${run}@${DOMAIN}`);
    ben = await newActor(browser, `ben.treasurer.${run}@${DOMAIN}`);
    carlaPhone = await newVisitor(browser, PHONE);
    await createOrg(ana, org);
    await createLevel(ana, org.slug, { name: "Regular", dues: "1200", period: "Every year", approval: "Automatic" });
    await createLevel(ana, org.slug, { name: "Lifetime", dues: "10000", period: "Once (lifetime)", approval: "Officer review" });
    await inviteOfficer(ana, org.slug, ben.email, "Treasurer");
    orgId = (await selectAsUser<{ id: string }>(ana.context, `organizations?select=id&slug=eq.${org.slug}`))[0].id;
  });

  test.afterAll(async () => {
    await ana?.context.close();
    await ben?.context.close();
    await carlaPhone?.context.close();
  });

  test("Step 1: on a 375 px phone, Carla opens the join page signed out; active levels show with dues in ₱", async () => {
    const page = carlaPhone.page;
    await page.goto(`/o/${org.slug}/join`);
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/join$`));
    await expect(page.getByRole("radio", { name: /Regular/ })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Lifetime/ })).toBeVisible();
    await expect(page.locator("body")).toContainText("₱1,200.00");
    await expect(page.locator("body")).toContainText("₱10,000.00");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  });

  test("Step 2: submitting without ticking the privacy notice shows a field error and saves nothing", async () => {
    const page = carlaPhone.page;
    await page.getByRole("radio", { name: /Lifetime/ }).check();
    await page.getByLabel("Full name", { exact: true }).fill(carla.name);
    await page.getByLabel("Email address", { exact: true }).fill(carla.email);
    await page.getByRole("button", { name: "Submit application" }).click();

    await expect(page.getByText("You must accept the privacy notice to apply.")).toBeVisible();
    await expect(page.getByRole("checkbox", { name: /privacy notice/ })).toHaveAttribute("aria-invalid", "true");
    await expect(page.getByRole("heading", { name: "Application sent" })).toHaveCount(0);

    const saved = await selectAsUser(ana.context, `applications?select=id&org_id=eq.${orgId}&applicant_email=eq.${encodeURIComponent(carla.email)}`);
    expect(saved).toHaveLength(0);
  });

  test("Step 3: with the notice ticked she sees a confirmation; the application keeps her consent time", async () => {
    const page = carlaPhone.page;
    const before = Date.now();
    await page.getByRole("checkbox", { name: /privacy notice/ }).check();
    await page.getByRole("button", { name: "Submit application" }).click();
    await expect(page.getByRole("heading", { name: "Application sent" })).toBeVisible();

    const [application] = await selectAsUser<{ consent_at: string | null; status: string }>(
      ana.context,
      `applications?select=consent_at,status&org_id=eq.${orgId}&applicant_email=eq.${encodeURIComponent(carla.email)}`,
    );
    expect(application.status).toBe("submitted");
    expect(application.consent_at).not.toBeNull();
    expect(Math.abs(Date.parse(application.consent_at!) - before)).toBeLessThan(120_000);
  });

  test("Step 4: Ana sees Carla in the review queue; Ben (treasurer) cannot open it", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/applications`);
    await expect(ana.page.getByRole("listitem").filter({ hasText: carla.email })).toBeVisible();

    await signIn(ben.page, ben.email);
    await gotoAsOfficer(ben, `/o/${org.slug}/dashboard`);
    await ben.page.goto(`/o/${org.slug}/applications`);
    await expect(ben.page.getByRole("heading", { name: "403 · Access denied" })).toBeVisible();
    await expect(ben.page.locator("body")).not.toContainText(carla.email);
  });

  test("Step 5: Ana approves with a note; a pending-payment member with the next number and an open first invoice exist", async () => {
    ({ memberNo, invoiceNo } = await approveApplication(ana, org.slug, carla.name, "Welcome to the club, Carla."));
    expect(memberNo).toMatch(/-00001$/);

    const [member] = await selectAsUser<{ id: string; status: string; member_no: string }>(
      ana.context,
      `members?select=id,status,member_no&org_id=eq.${orgId}&email=eq.${encodeURIComponent(carla.email)}`,
    );
    expect(member).toMatchObject({ status: "pending_payment", member_no: memberNo });
    const invoices = await selectAsUser<{ invoice_no: string; status: string; amount_centavos: number }>(
      ana.context,
      `invoices?select=invoice_no,status,amount_centavos&member_id=eq.${member.id}`,
    );
    expect(invoices).toEqual([{ invoice_no: invoiceNo, status: "open", amount_centavos: 1_000_000 }]);

    const [application] = await selectAsUser<{ notes: string | null }>(
      ana.context,
      `applications?select=notes&org_id=eq.${orgId}&applicant_email=eq.${encodeURIComponent(carla.email)}`,
    );
    expect(application.notes).toBe("Welcome to the club, Carla.");
  });

  test("Step 6: the outbox viewer has one queued approval email to Carla", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/outbox`);
    const rows = ana.page.getByRole("row").filter({ hasText: carla.email });
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Application approved");
    await expect(rows).toContainText(/Queued/);
  });

  test("Step 7: the members table finds her by 'Santos'; her page shows the status history", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/members?q=Santos`);
    const row = ana.page.getByRole("row").filter({ hasText: carla.name });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(memberNo);
    await expect(row).toContainText("Pending payment");

    await row.getByRole("link", { name: new RegExp(carla.name) }).first().click();
    const history = ana.page.getByRole("list", { name: "Status changes, newest first" });
    await expect(history).toBeVisible();
    await expect(history.getByRole("listitem").first()).toContainText("Pending payment");
    await expect(history).toContainText("Application approved");
  });

  test("Step 8: Carla signs in with the email she applied with; her dashboard shows the open invoice", async ({ browser }) => {
    const member = await newActor(browser, carla.email, PHONE);
    try {
      await signIn(member.page, carla.email);
      await member.page.goto("/");
      await expect(member.page.locator("main")).toContainText(org.name);
      await expect(member.page.locator("main")).toContainText("₱10,000.00");
      await expect(member.page.locator("main")).toContainText("1 open invoice");

      const [linked] = await selectAsUser<{ profile_id: string | null }>(member.context, `members?select=profile_id&org_id=eq.${orgId}`);
      expect(linked.profile_id).not.toBeNull();
    } finally {
      await member.context.close();
    }
  });
});
