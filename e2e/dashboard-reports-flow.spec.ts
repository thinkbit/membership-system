import AxeBuilder from "@axe-core/playwright";
import { loadEnvConfig } from "@next/env";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

import { addDays, manilaToday } from "../src/lib/domain/dashboard";
import { completeOfficerMfa, fillLevelForm, rpcAsUser, setAnniversaryYear, signIn } from "./helpers";

/*
 * MEM-10-3 main flow of the officer dashboard, on the local stack:
 *   1. A new org's owner sees "Dues collected this month" at ₱0.00. A member applies, is approved,
 *      sends a GCash proof for the ₱500.00 invoice, and the owner confirms it: dues collected this
 *      month (and this year) rise by exactly ₱500.00 and the chart counts one new member.
 *   2. A member opens the org dashboard and sees no KPI or report; calling the report functions
 *      through the API answers HTTP 403. The owner calling them with another org's id (the seed org)
 *      also gets HTTP 403.
 *   3. With backdated fake invoices (written with the local service role key, test setup only), the
 *      retention widget shows its populated state (100%, 1 of 1) and dues ageing a ₱250.00 invoice
 *      31–60 days overdue; axe is clean and nothing scrolls sideways at 375 px and 1440 px.
 *   4. The report date: an impossible date shows a plain error (no crash, today's figures); a valid
 *      earlier date moves every report to that day.
 * Fake data only: fresh @example.com users, org and member per run.
 */

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);
/** Seed org "Sample Alumni Association" (supabase/seed.sql): another org, for the crafted-id check. */
const SEED_ORG_ID = "a0000000-0000-4000-8000-000000000001";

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

async function newPage(browser: Browser): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

/** The value shown on a KPI card, e.g. "₱500.00". */
async function kpiValue(page: Page, label: string): Promise<string> {
  const card = page.locator('[data-slot="card"]').filter({ hasText: label });
  return (await card.locator('[data-slot="card-title"]').innerText()).trim();
}

/** "₱1,234.50" -> 123450 centavos. */
function centavos(text: string): number {
  const match = text.match(/^₱([\d,]+)\.(\d{2})$/);
  if (!match) throw new Error(`Not a peso amount: ${text}`);
  return Number(match[1].replace(/,/g, "")) * 100 + Number(match[2]);
}

/**
 * Test setup only: writes rows with the LOCAL service role key (SUPABASE_SERVICE_ROLE_KEY in
 * .env.local, the same key the renewals job route uses). Never point this at a shared project.
 */
async function serviceRest<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  loadEnvConfig(process.cwd());
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (.env.local)");
  if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Backdated fixtures are for the local stack only");
  const response = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/${path}`, {
    method: init.method ?? "GET",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Accept-Profile": "membership",
      "Content-Profile": "membership",
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!response.ok) throw new Error(`REST ${path} failed with HTTP ${response.status}: ${await response.text()}`);
  return (await response.json()) as T;
}

async function expectAccessible(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `no sideways page scroll: ${label}`).toBeLessThanOrEqual(1);
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const blocking = results.violations.filter((v) => BLOCKING_IMPACTS.has(v.impact ?? ""));
  expect(
    blocking.map((v) => ({ rule: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target.join(" ")) })),
    `axe: ${label}`,
  ).toEqual([]);
}

test("a confirmed ₱500.00 payment raises dues collected; reports fill in; members and other orgs are refused", async ({
  page,
  browser,
}) => {
  test.setTimeout(240_000);
  const run = Date.now().toString(36);
  const slug = `e2e-dash-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const member = { name: `Rhea Reportes ${run}`, email: `e2e.dash.member.${run}@${domain}` };
  const reference = `GC${run.toUpperCase()}10`;
  const today = manilaToday(new Date());

  // Owner: a new anniversary-year org (full first-year dues) with a ₱500 yearly level.
  await signIn(page, `e2e.dash.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Dashboard Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await gotoAsOfficer(page, `/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Yearly", approval: "Officer review" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();
  await setAnniversaryYear(page, slug);

  // Dues collected before the payment.
  await gotoAsOfficer(page, `/o/${slug}/dashboard`);
  const monthBefore = centavos(await kpiValue(page, "Dues collected this month"));
  const yearBefore = centavos(await kpiValue(page, "Dues collected this year"));
  expect(monthBefore).toBe(0);

  // A visitor applies; the owner approves (first invoice ₱500.00).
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

  // Member: sends a GCash proof for the ₱500.00 invoice.
  const memberSide = await newPage(browser);
  const memberPage = memberSide.page;
  await signIn(memberPage, member.email);
  await memberPage.goto("/invoices");
  await expect(memberPage.getByText("₱500.00").first()).toBeVisible();
  const invoiceNo = (await memberPage.getByText(/INV-\d{5}/).first().innerText()).match(/INV-\d{5}/)![0];
  await memberPage.getByRole("radio", { name: "GCash" }).check();
  await memberPage.getByLabel("Reference number").fill(reference);
  await memberPage.getByLabel("Choose screenshot or file").setInputFiles({ name: "gcash.png", mimeType: "image/png", buffer: PNG_PROOF });
  await memberPage.getByRole("button", { name: `Send proof for ${invoiceNo}` }).click();
  await expect(memberPage.getByRole("listitem", { name: `Invoice ${invoiceNo}` }).getByRole("status")).toContainText(
    "Waiting for review",
  );

  // Owner confirms the ₱500.00 payment.
  await gotoAsOfficer(page, `/o/${slug}/payments`);
  const queueItem = page.getByRole("listitem").filter({ hasText: reference });
  await queueItem.getByRole("button", { name: `Confirm payment for ${invoiceNo} from ${member.name}` }).click();
  await page
    .getByRole("alertdialog", { name: `Confirm ₱500.00 from ${member.name} for ${invoiceNo}?` })
    .getByRole("button", { name: `Confirm payment for ${invoiceNo}` })
    .click();
  await expect(page.getByRole("status").filter({ hasText: `Payment for ${invoiceNo} confirmed` })).toBeVisible();

  // 1. Dues collected this month and this year rose by exactly ₱500.00; the chart has one new member.
  await page.goto(`/o/${slug}/dashboard`);
  expect(centavos(await kpiValue(page, "Dues collected this month")) - monthBefore).toBe(50_000);
  expect(centavos(await kpiValue(page, "Dues collected this year")) - yearBefore).toBe(50_000);
  expect(await kpiValue(page, "Dues collected this month")).toBe("₱500.00");
  await expect(page.getByRole("img", { name: /: 1 new and 0 lapsed in total\./ })).toBeVisible();

  // 2. The member: plain org page, no KPI or report; the report functions answer HTTP 403.
  const memberHome = await memberPage.goto(`/o/${slug}/dashboard`);
  expect(memberHome?.status()).toBe(200);
  await expect(memberPage.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(memberPage.locator("main")).not.toContainText("Dues collected");
  await expect(memberPage.getByRole("heading", { name: "Retention rate" })).toHaveCount(0);
  await expect(memberPage.getByRole("heading", { name: "Dues ageing" })).toHaveCount(0);

  const [{ id: memberId, org_id: orgId }] = await serviceRest<{ id: string; org_id: string }[]>(
    `members?select=id,org_id&email=eq.${encodeURIComponent(member.email)}`,
  );
  for (const fn of ["dashboard_member_flow", "dashboard_retention", "dashboard_dues_ageing"]) {
    await expect(rpcAsUser(memberSide.context, fn, { org: orgId }), `member: ${fn}`).rejects.toThrow(/HTTP 403/);
    // The owner, with a crafted id of an org they are not part of.
    await expect(rpcAsUser(page.context(), fn, { org: SEED_ORG_ID }), `owner, other org: ${fn}`).rejects.toThrow(/HTTP 403/);
  }
  await expect(
    rpcAsUser(memberSide.context, "dues_collected_centavos", {
      org: orgId,
      period_start: `${addDays(today, -1)}T00:00:00+08:00`,
      period_end: `${today}T00:00:00+08:00`,
    }),
  ).rejects.toThrow(/HTTP 403/);
  // The owner's own org works through the same API.
  const [ownRetention] = await rpcAsUser<{ due_members: number }[]>(page.context(), "dashboard_retention", { org: orgId });
  expect(ownRetention.due_members).toBe(0);
  await memberSide.context.close();

  // 3. Backdated fake invoices: a term that ended 31 days ago and was renewed (waived) the next day,
  //    and an open ₱250.00 invoice due 45 days ago.
  const fixture = (n: number, extra: Record<string, unknown>) => ({
    org_id: orgId,
    member_id: memberId,
    invoice_no: `E2E-${run.toUpperCase()}-${n}`,
    ...extra,
  });
  await serviceRest("invoices", {
    method: "POST",
    body: [
      fixture(1, {
        amount_centavos: 50_000,
        due_on: addDays(today, -395),
        period_start: addDays(today, -395),
        period_end: addDays(today, -31),
        status: "waived",
        waived_reason: "E2E fixture: earlier term",
      }),
      fixture(2, {
        amount_centavos: 50_000,
        due_on: addDays(today, -30),
        period_start: addDays(today, -30),
        period_end: addDays(today, 334),
        status: "waived",
        waived_reason: "E2E fixture: renewal",
      }),
      fixture(3, {
        amount_centavos: 25_000,
        due_on: addDays(today, -45),
        period_start: null,
        period_end: null,
        status: "open",
        waived_reason: null,
      }),
    ],
  });

  for (const viewport of [
    { width: 375, height: 812 },
    { width: 1440, height: 900 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(`/o/${slug}/dashboard`);
    const retention = page.getByRole("region", { name: "Retention rate" });
    await expect(retention.getByText("100%", { exact: true })).toBeVisible();
    await expect(retention.getByText("1 of 1 member due to renew did renew")).toBeVisible();
    await expect(retention.getByText("Retention rate = members who renewed ÷ members due to renew.")).toBeVisible();
    const overdue = page.locator('[data-bucket="31-60"]');
    await expect(overdue).toContainText("₱250.00");
    await expect(overdue).toContainText("1 invoice");
    await expect(page.locator('[data-bucket="0-30"]')).toContainText("0 invoices");
    await expect(page.getByRole("region", { name: "Dues ageing" })).toContainText("Total overdue: ₱250.00 in 1 invoice");
    await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
    await expectAccessible(page, `populated dashboard at ${viewport.width}px`);
  }

  // 4. Report date: an impossible date is refused with a plain message, today's figures stay.
  await page.goto(`/o/${slug}/dashboard?asOf=2026-02-30`);
  await expect(page.locator("main").getByRole("alert")).toHaveText(
    "Enter the report date as a real calendar date (YYYY-MM-DD). Showing today's figures instead.",
  );
  await expect(page.getByLabel("Report date", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByRole("region", { name: "Retention rate" }).getByText("100%", { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText(/select |membership\.|SQLSTATE|22008/);

  // A valid earlier date (40 days ago): the renewed term had not ended yet, the ₱250.00 invoice was
  // 5 days overdue, and the new member had not joined.
  const earlier = addDays(today, -40);
  await page.getByLabel("Report date", { exact: true }).fill(earlier);
  await page.getByRole("button", { name: "Show reports" }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]asOf=${earlier}$`));
  await expect(page.getByRole("heading", { level: 3, name: "No renewals were due in the last 12 months" })).toBeVisible();
  await expect(page.locator('[data-bucket="0-30"]')).toContainText("₱250.00");
  await expect(page.getByRole("heading", { level: 3, name: "No new or lapsed members in the last 12 months" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to today" })).toBeVisible();
  await expectAccessible(page, "dashboard with a report date");
});
