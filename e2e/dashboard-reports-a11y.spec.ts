import AxeBuilder from "@axe-core/playwright";
import { loadEnvConfig } from "@next/env";
import { expect, test, type Locator, type Page } from "@playwright/test";

import { addDays, manilaToday } from "../src/lib/domain/dashboard";
import { completeOfficerMfa, signIn } from "./helpers";

/*
 * MEM-10-4 accessibility and layout pass of the officer dashboard (KPIs, new-vs-lapsed chart,
 * retention, dues ageing, report date), on the local stack:
 *   - axe (WCAG 2.2 A/AA + best practices) reports no critical or serious issue in the empty,
 *     populated, chart-table-open and invalid-date states, at 375 px and 1440 px, light and dark;
 *   - nothing scrolls sideways; at 375 px the KPI cards stack, at 1440 px they share one row;
 *   - every KPI has a plain label and a note on how it is counted;
 *   - the chart has a text summary and a table, its legend names the bar patterns, and the
 *     table opens from the keyboard with a visible focus ring; the report date works by keyboard;
 *   - thin data is explained in words (no one joined, few members due to renew).
 * The populated state uses fake rows written with the LOCAL service role key (test setup only).
 * Fake data only: a fresh @example.com owner and org per run.
 */

const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);
const VIEWPORTS = [
  { name: "375px", width: 375, height: 812 },
  { name: "1440px", width: 1440, height: 900 },
] as const;
const KPI_LABELS = ["Renewals due in 30 days", "Dues collected this month", "Dues collected this year"];

/** Test setup only: rows written with the local service role key from .env.local. */
async function serviceRest<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  loadEnvConfig(process.cwd());
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (.env.local)");
  if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Fixtures are for the local stack only");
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

async function expectNoSeriousAxeIssues(page: Page, label: string) {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const blocking = results.violations.filter((v) => BLOCKING_IMPACTS.has(v.impact ?? ""));
  expect(
    blocking.map((v) => ({ rule: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target.join(" ")) })),
    `axe: ${label}`,
  ).toEqual([]);
}

async function expectNoSidewaysScroll(page: Page, label: string) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, `no sideways scroll: ${label}`).toBeLessThanOrEqual(1);
}

/** Runs axe and the scroll check in light and dark mode at both widths; `prepare` sets up the state after each load. */
async function checkEverywhere(page: Page, path: string, state: string, prepare?: () => Promise<void>) {
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 2, name: "Dues ageing" })).toBeVisible();
      if (prepare) await prepare();
      await expectNoSeriousAxeIssues(page, `${state} ${viewport.name} ${colorScheme}`);
      await expectNoSidewaysScroll(page, `${state} ${viewport.name} ${colorScheme}`);
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
}

function kpiCard(page: Page, label: string): Locator {
  return page.getByRole("region", { name: "Key numbers" }).locator('[data-slot="card"]').filter({ hasText: label });
}

test("dashboard reports: axe clean, readable layout, keyboard and plain notes in every state", async ({ page }) => {
  test.setTimeout(300_000);
  const run = Date.now().toString(36);
  const slug = `e2e-dash-a11y-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const today = manilaToday(new Date());
  const dashboard = `/o/${slug}/dashboard`;

  await signIn(page, `e2e.dash.a11y.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Dashboard A11y ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await page.goto(dashboard);
  await expect(page).toHaveURL(new RegExp(`${dashboard}$`));

  // 1. Empty org: every report shows its empty state.
  await checkEverywhere(page, dashboard, "empty");

  // Every KPI has a plain label and a note on how it is counted.
  for (const label of KPI_LABELS) {
    const card = kpiCard(page, label);
    await expect(card).toHaveCount(1);
    await expect(card.locator('[data-slot="card-content"]')).not.toBeEmpty();
  }
  await expect(kpiCard(page, "Dues collected this month")).toContainText("Proofs waiting for review are not counted.");
  await expect(page.locator('[data-slot="card"]').filter({ hasText: "Members" }).first()).toContainText(
    "Everyone on the member list",
  );

  // Layout: KPI cards stack at 375 px, one row at 1440 px.
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    const boxes = await Promise.all(KPI_LABELS.map(async (label) => (await kpiCard(page, label).boundingBox())!));
    if (viewport.width === 375) {
      for (let i = 1; i < boxes.length; i++) {
        expect(boxes[i].y, `KPI ${i} under KPI ${i - 1} at 375 px`).toBeGreaterThan(boxes[i - 1].y + boxes[i - 1].height - 1);
        expect(Math.abs(boxes[i].x - boxes[0].x)).toBeLessThanOrEqual(1);
      }
    } else {
      for (const box of boxes) expect(Math.abs(box.y - boxes[0].y), "KPI cards in one row at 1440 px").toBeLessThanOrEqual(1);
    }
  }

  // 2. Populated: fake members and invoices like a small club (one member joined 40 days ago and
  //    renewed, five members were due, one lapsed this month, three overdue invoices).
  const [org] = await serviceRest<{ id: string }[]>(`organizations?select=id&slug=eq.${slug}`);
  const [level] = await serviceRest<{ id: string }[]>("membership_levels", {
    method: "POST",
    body: { org_id: org.id, name: "Regular", dues_centavos: 50_000, period: "year", approval: "review" },
  });
  const memberRows = [0, 1, 2, 3, 4].map((i) => ({
    org_id: org.id,
    level_id: level.id,
    email: `e2e.dash.a11y.m${i}.${run}@${domain}`,
    full_name: `Mika Muestra ${i} ${run}`,
    member_no: `E2E-${run.toUpperCase()}-${i}`,
    status: "active",
    joined_on: i === 0 ? addDays(today, -40) : "2020-01-01",
    expires_on: i === 0 ? addDays(today, 325) : addDays(today, -20 - i),
  }));
  const members = await serviceRest<{ id: string; member_no: string }[]>("members", { method: "POST", body: memberRows });
  const byNo = new Map(members.map((m) => [m.member_no, m.id]));
  const id = (i: number) => byNo.get(`E2E-${run.toUpperCase()}-${i}`)!;
  // Member 4 lapses today (active -> grace -> lapsed, written to the status history by the trigger).
  await serviceRest(`members?id=eq.${id(4)}`, { method: "PATCH", body: { status: "grace" } });
  await serviceRest(`members?id=eq.${id(4)}`, { method: "PATCH", body: { status: "lapsed" } });
  const invoice = (n: number, member: number, extra: Record<string, unknown>) => ({
    org_id: org.id,
    member_id: id(member),
    invoice_no: `E2E-${run.toUpperCase()}-INV-${n}`,
    amount_centavos: 50_000,
    period_start: null,
    period_end: null,
    waived_reason: null,
    status: "open",
    ...extra,
  });
  await serviceRest("invoices", {
    method: "POST",
    body: [
      // Member 0: a term that ended 41 days ago, renewed (waived) from the next day.
      invoice(1, 0, { due_on: addDays(today, -405), period_start: addDays(today, -405), period_end: addDays(today, -41), status: "waived", waived_reason: "E2E fixture" }),
      invoice(2, 0, { due_on: addDays(today, -40), period_start: addDays(today, -40), period_end: addDays(today, 325), status: "waived", waived_reason: "E2E fixture" }),
      // Overdue: 10, 45 and 90 days.
      invoice(3, 1, { due_on: addDays(today, -10), amount_centavos: 12_345 }),
      invoice(4, 2, { due_on: addDays(today, -45), amount_centavos: 50_000 }),
      invoice(5, 3, { due_on: addDays(today, -90), amount_centavos: 75_050 }),
    ],
  });

  await page.setViewportSize(VIEWPORTS[1]);
  await page.goto(dashboard);
  // Due to renew: members 0..4 (member 0 via the waived term, 1..4 via expires_on); renewed: member 0.
  const retention = page.getByRole("region", { name: "Retention rate" });
  await expect(retention.getByText("20%", { exact: true })).toBeVisible();
  await expect(retention).toContainText("1 of 5 members due to renew did renew");
  await expect(retention).toContainText("Only 5 members were due to renew, so each renewal moves the rate by about 20 percentage points.");
  const chart = page.getByRole("region", { name: "New and lapsed members" });
  await expect(chart.getByRole("img", { name: /: 1 new and 1 lapsed in total\./ })).toBeVisible();
  await expect(chart).toContainText("New members (solid bars, left)");
  await expect(chart).toContainText("Lapsed members (striped bars, right)");
  await expect(chart).toContainText("of the 12 months had no new or lapsed members, so they have no bars.");
  const ageing = page.getByRole("region", { name: "Dues ageing" });
  await expect(ageing.locator('[data-bucket="0-30"]')).toContainText("₱123.45");
  await expect(ageing.locator('[data-bucket="31-60"]')).toContainText("₱500.00");
  await expect(ageing.locator('[data-bucket="over-60"]')).toContainText("₱750.50");
  await expect(ageing).toContainText("Total overdue: ₱1,373.95 in 3 invoices");

  await checkEverywhere(page, dashboard, "populated");

  // 3. The chart's table opens from the keyboard, with a visible focus ring.
  await page.setViewportSize(VIEWPORTS[0]);
  await page.goto(dashboard);
  await page.getByRole("button", { name: "Show reports" }).focus();
  await page.keyboard.press("Tab");
  const summary = chart.getByText("Show the numbers as a table");
  await expect(summary).toBeFocused();
  const ring = await summary.evaluate((el) => getComputedStyle(el).boxShadow);
  expect(ring, "visible focus ring on the table toggle").not.toBe("none");
  await page.keyboard.press("Enter");
  const table = chart.getByRole("table", { name: /New and lapsed members per month/ });
  await expect(table).toBeVisible();
  await expect(table.getByRole("rowheader")).toHaveCount(12);
  await checkEverywhere(page, dashboard, "table open", async () => {
    await chart.getByText("Show the numbers as a table").click();
    await expect(chart.getByRole("table", { name: /New and lapsed members per month/ })).toBeVisible();
  });

  // 4. Report date by keyboard, then an invalid date: plain error, linked to the field.
  await page.setViewportSize(VIEWPORTS[0]);
  await page.goto(dashboard);
  const field = page.getByLabel("Report date", { exact: true });
  await field.fill(addDays(today, -60));
  await field.press("Enter");
  await expect(page).toHaveURL(new RegExp(`asOf=${addDays(today, -60)}$`));
  await expect(page.getByRole("link", { name: "Show today" })).toBeVisible();
  await checkEverywhere(page, `${dashboard}?asOf=2026-02-30`, "invalid report date", async () => {
    await expect(page.locator("main").getByRole("alert")).toContainText("Enter the report date as a real calendar date");
    await expect(page.getByLabel("Report date", { exact: true })).toHaveAttribute("aria-describedby", "asOf-hint asOf-error");
  });
});
