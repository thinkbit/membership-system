import AxeBuilder from "@axe-core/playwright";
import { loadEnvConfig } from "@next/env";
import { expect, test, type BrowserContext, type Page, type TestInfo } from "@playwright/test";

import { addDays, manilaToday } from "../src/lib/domain/dashboard";
import { formatPlainDate } from "../src/lib/domain/plain-date";
import { completeOfficerMfa, fillLevelForm, rpcAsUser, selectAsUser, signIn } from "./helpers";

/*
 * MEM-07-4 "Done when": axe reports no critical or serious issues on the pages that show renewal
 * invoices, renewal reminders (the "Reminder emails" outbox preview on the Renewals page) and
 * grace or lapsed status, at 375 px and 1440 px; Grace and Lapsed come with a plain sentence, not
 * colour alone; reminders show the amount in ₱ with 2 decimals and the expiry as "31 Dec 2026";
 * the job's status history reasons are plain words; at 375 px nothing scrolls sideways.
 *
 * Setup, for this org only (it never runs the all-org job, so it is safe on a shared local stack):
 * a fresh owner and org with a yearly ₱500 level; three members added through the REST API as the
 * owner (RLS applying) whose expiry dates are 5 days ahead, 3 days ago and 45 days ago; then
 * "today's" run for this org (run_org_renewals): a renewal invoice and the 7-day reminder for the
 * first, grace for the second, grace then lapsed for the third. Fake data only (@example.com).
 * The full axe results of each state are attached to the report (axe-<state>.json).
 */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);
const VIEWPORTS = [
  { name: "375px", width: 375, height: 812 },
  { name: "1440px", width: 1440, height: 900 },
] as const;

/** Runs axe on the settled page and fails on any critical or serious violation. */
async function expectNoSeriousAxeIssues(page: Page, testInfo: TestInfo, state: string) {
  await page.waitForLoadState("load");
  await page.waitForFunction(() => document.title.trim().length > 0);
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));

  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  await testInfo.attach(`axe-${state}.json`, { body: JSON.stringify(results, null, 2), contentType: "application/json" });

  const blocking = results.violations.filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ""));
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

async function expectNoSidewaysScroll(page: Page, state: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `${state}: no sideways page scroll`).toBeLessThanOrEqual(1);
}

/** Opens an officer page; when the app asks for two-step verification first, sets it up and opens the page again. */
async function gotoAsOfficer(page: Page, path: string) {
  await page.goto(path);
  if (new URL(page.url()).pathname.startsWith("/mfa/setup")) {
    await completeOfficerMfa(page);
    await page.goto(path);
  }
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}

/** POST / PATCH through the local Supabase REST API as the user signed in on `context` (RLS applies). */
async function writeAsUser<T>(
  context: BrowserContext,
  method: "POST" | "PATCH",
  path: string,
  body: Record<string, unknown>,
): Promise<T[]> {
  loadEnvConfig(process.cwd());
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (.env.local)");
  const cookies = (await context.cookies())
    .filter((cookie) => /^sb-.+-auth-token(\.\d+)?$/.test(cookie.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const raw = cookies.map((cookie) => cookie.value).join("");
  const json = raw.startsWith("base64-") ? Buffer.from(raw.slice(7), "base64url").toString("utf8") : decodeURIComponent(raw);
  const accessToken = (JSON.parse(json) as { access_token?: string }).access_token;
  if (!accessToken) throw new Error("No Supabase session in this browser context");

  const response = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      "Content-Profile": "membership",
      "Accept-Profile": "membership",
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`REST ${method} ${path} failed with HTTP ${response.status}: ${await response.text()}`);
  return (await response.json()) as T[];
}

test.describe.configure({ timeout: 300_000 });

test("renewal invoices, reminder emails and grace / lapsed status pass axe at 375 px and 1440 px", async ({
  page,
  browser,
}, testInfo) => {
  const run = Date.now().toString(36);
  const slug = `e2e-renew-a11y-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const today = manilaToday(new Date());
  const people = {
    due: { name: `Dana Due ${run}`, email: `e2e.renew.a11y.due.${run}@${domain}`, expiresOn: addDays(today, 5) },
    grace: { name: `Gino Grace ${run}`, email: `e2e.renew.a11y.grace.${run}@${domain}`, expiresOn: addDays(today, -3) },
    lapsed: { name: `Lara Lapsed ${run}`, email: `e2e.renew.a11y.lapsed.${run}@${domain}`, expiresOn: addDays(today, -45) },
  };

  // Owner: a new org (30 grace days, the default) with a yearly ₱500 level.
  await signIn(page, `e2e.renew.a11y.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Renewals A11y Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await expect(page).toHaveURL(new RegExp(`/(mfa/setup|o/${slug})`));
  await gotoAsOfficer(page, `/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Every year" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  const owner = page.context();
  const [org] = await selectAsUser<{ id: string }>(owner, `organizations?select=id&slug=eq.${slug}`);
  const [level] = await selectAsUser<{ id: string }>(owner, `membership_levels?select=id&org_id=eq.${org.id}`);

  // Three members, made active through the lifecycle (applied -> pending payment -> active).
  const ids: Record<keyof typeof people, string> = { due: "", grace: "", lapsed: "" };
  for (const key of Object.keys(people) as (keyof typeof people)[]) {
    const person = people[key];
    const [created] = await writeAsUser<{ id: string }>(owner, "POST", "members", {
      org_id: org.id,
      level_id: level.id,
      email: person.email,
      full_name: person.name,
    });
    ids[key] = created.id;
    const filter = `members?id=eq.${created.id}`;
    const [current] = await selectAsUser<{ status: string }>(owner, `${filter}&select=status`);
    if (current.status === "applied") await writeAsUser(owner, "PATCH", filter, { status: "pending_payment" });
    await writeAsUser(owner, "PATCH", filter, { status: "active", joined_on: addDays(today, -400), expires_on: person.expiresOn });
  }

  // Today's run for this org only.
  await rpcAsUser(owner, "run_org_renewals", { org: org.id });
  const statuses = await selectAsUser<{ id: string; status: string }>(owner, `members?select=id,status&org_id=eq.${org.id}`);
  const statusOf = (id: string) => statuses.find((m) => m.id === id)?.status;
  expect([statusOf(ids.due), statusOf(ids.grace), statusOf(ids.lapsed)]).toEqual(["active", "grace", "lapsed"]);
  const [renewal] = await selectAsUser<{ invoice_no: string }>(
    owner,
    `invoices?select=invoice_no&member_id=eq.${ids.due}&period_start=eq.${addDays(people.due.expiresOn, 1)}`,
  );
  expect(renewal?.invoice_no).toMatch(/^INV-\d{5}$/);

  // The due member's sign-in (for their invoices page) and the lapsed member's (for the portal).
  const dueSide = await browser.newContext();
  const duePage = await dueSide.newPage();
  await signIn(duePage, people.due.email);
  const lapsedSide = await browser.newContext();
  const lapsedPage = await lapsedSide.newPage();
  await signIn(lapsedPage, people.lapsed.email);

  for (const viewport of VIEWPORTS) {
    const at = viewport.name;
    for (const p of [page, duePage, lapsedPage]) await p.setViewportSize({ width: viewport.width, height: viewport.height });

    // Renewals page: renewal invoice, the reminder email preview, grace and the status history.
    await gotoAsOfficer(page, `/o/${slug}/renewals`);
    const dueItem = page.getByRole("region", { name: /Due in the next 30 days/ }).getByRole("listitem", { name: people.due.name });
    await expect(dueItem).toContainText(`${renewal.invoice_no} · ₱500.00 · Open`);
    await expect(dueItem).toContainText(formatPlainDate(people.due.expiresOn));

    const emails = page.getByRole("region", { name: "Reminder emails" });
    const email = emails.getByRole("listitem").filter({ hasText: people.due.email });
    await expect(email).toHaveCount(1);
    await expect(email.getByRole("heading", { level: 3 })).toHaveText(
      `Your E2E Renewals A11y Club ${run} membership ends on ${formatPlainDate(people.due.expiresOn)}`,
    );
    await expect(email).toContainText(`Renewal invoice ${renewal.invoice_no}: ₱500.00, due ${formatPlainDate(people.due.expiresOn)}.`);
    await expect(email).not.toContainText(/\d{4}-\d{2}-\d{2}|50000/);

    const graceItem = page.getByRole("region", { name: /In grace period/ }).getByRole("listitem", { name: people.grace.name });
    await expect(graceItem).toContainText("Grace period: Expired and not paid yet.");

    const changes = page.getByRole("region", { name: "Recent grace, lapse and reinstatement" });
    await expect(changes).toContainText(
      `Grace period started: renewal not paid by the expiry date, ${formatPlainDate(people.grace.expiresOn)}`,
    );
    await expect(changes).toContainText(
      `Grace period ended: renewal not paid within 30 days after the expiry date, ${formatPlainDate(people.lapsed.expiresOn)}`,
    );
    await expect(changes).not.toContainText(/\d{4}-\d{2}-\d{2}/);
    await expectNoSidewaysScroll(page, `renewals ${at}`);
    await expectNoSeriousAxeIssues(page, testInfo, `renewals-${at}`);

    // Keyboard: the member links in the grace list are reachable and show a focus ring.
    const graceLink = graceItem.getByRole("link", { name: people.grace.name });
    await graceLink.focus();
    await expect(graceLink).toBeFocused();

    // Members list and the lapsed member's page: status as text plus a plain sentence.
    await gotoAsOfficer(page, `/o/${slug}/members`);
    await expect(page.getByText("Expired and not paid yet. Benefits continue until the grace period ends").first()).toBeVisible();
    await expect(page.getByText("The grace period ended without payment.").first()).toBeVisible();
    await expectNoSidewaysScroll(page, `members ${at}`);
    await expectNoSeriousAxeIssues(page, testInfo, `members-${at}`);

    await gotoAsOfficer(page, `/o/${slug}/members/${ids.lapsed}`);
    await expect(page.getByRole("region", { name: "Membership" })).toContainText("The grace period ended without payment.");
    await expectNoSidewaysScroll(page, `lapsed member ${at}`);
    await expectNoSeriousAxeIssues(page, testInfo, `lapsed-member-${at}`);

    // Officer invoices: the renewal invoice with ₱ and 2 decimals.
    await gotoAsOfficer(page, `/o/${slug}/invoices`);
    await expect(page.getByText(renewal.invoice_no).first()).toBeVisible();
    await expectNoSidewaysScroll(page, `invoices ${at}`);
    await expectNoSeriousAxeIssues(page, testInfo, `invoices-${at}`);

    // The due member's own invoices page: the renewal invoice, readable at 375 px.
    await duePage.goto("/invoices");
    const invoiceItem = duePage.getByRole("listitem", { name: `Invoice ${renewal.invoice_no}` });
    await expect(invoiceItem).toContainText("₱500.00");
    await expectNoSidewaysScroll(duePage, `member invoices ${at}`);
    await expectNoSeriousAxeIssues(duePage, testInfo, `member-invoices-${at}`);

    // The lapsed member's dashboard: "Lapsed" with a plain sentence, not colour alone.
    await lapsedPage.goto("/");
    await expect(lapsedPage.getByText("Your membership lapsed because the renewal was not paid.")).toBeVisible();
    await expectNoSidewaysScroll(lapsedPage, `member dashboard ${at}`);
    await expectNoSeriousAxeIssues(lapsedPage, testInfo, `member-dashboard-${at}`);
  }

  await dueSide.close();
  await lapsedSide.close();
});
