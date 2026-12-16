import AxeBuilder from "@axe-core/playwright";
import { loadEnvConfig } from "@next/env";
import { expect, test, type BrowserContext, type Page, type TestInfo } from "@playwright/test";

import { addDays, manilaToday } from "../src/lib/domain/dashboard";
import { formatPlainDate } from "../src/lib/domain/plain-date";
import { completeOfficerMfa, fillLevelForm, rpcAsUser, selectAsUser, signIn } from "./helpers";

/*
 * MEM-07-5 "Done when": the renewals board shows three lists with counts (due in 30 days, in
 * grace, lapsed this month), each member with number, name, level, expiry date and open amount in
 * ₱; at 375 px the lists stack and each count stays visible; the reminder button names its
 * audience and asks for confirmation; sending queues one outbox email per member in the list and
 * the screen says how many; treasurers see the board read-only and members get 403; axe reports
 * no critical or serious issues on the board and the confirmation dialog at 375 px and 1440 px.
 *
 * Setup, for this org only (it never runs the all-org job, so it is safe on a shared local stack):
 * a fresh owner and org with a yearly ₱500 level, a treasurer invited from Settings, and three
 * members added through the REST API as the owner (RLS applying) whose expiry dates are 5 days
 * ahead, 3 days ago and 45 days ago; then "today's" run for this org: a ₱500 renewal invoice for
 * the first, grace for the second, grace then lapsed (today, so this month) for the third.
 * "Expiring today" and "lapsed last month" are covered by the unit and SQL tests (they need
 * fixed dates). Fake data only (@example.com).
 */
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
const BLOCKING_IMPACTS = new Set(["critical", "serious"]);

async function expectNoSeriousAxeIssues(page: Page, testInfo: TestInfo, state: string) {
  await page.waitForLoadState("load");
  await page.waitForFunction(() => document.getAnimations().every((animation) => animation.playState !== "running"));
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  await testInfo.attach(`axe-${state}.json`, { body: JSON.stringify(results, null, 2), contentType: "application/json" });
  const blocking = results.violations.filter((violation) => BLOCKING_IMPACTS.has(violation.impact ?? ""));
  expect(
    blocking.map((violation) => ({
      rule: violation.id,
      impact: violation.impact,
      targets: violation.nodes.map((node) => node.target.join(" ")),
    })),
    `axe critical/serious issues on "${state}"`,
  ).toEqual([]);
}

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

test("renewals board: three lists, one-click reminders, roles and axe at 375 px and 1440 px", async ({ page, browser }, testInfo) => {
  const run = Date.now().toString(36);
  const slug = `e2e-renew-board-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const today = manilaToday(new Date());
  const treasurerEmail = `e2e.board.treasurer.${run}@${domain}`;
  const people = {
    due: { name: `Dana Due ${run}`, email: `e2e.board.due.${run}@${domain}`, expiresOn: addDays(today, 5) },
    grace: { name: `Gino Grace ${run}`, email: `e2e.board.grace.${run}@${domain}`, expiresOn: addDays(today, -3) },
    lapsed: { name: `Lara Lapsed ${run}`, email: `e2e.board.lapsed.${run}@${domain}`, expiresOn: addDays(today, -45) },
  };

  await signIn(page, `e2e.board.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Renewals Board Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await expect(page).toHaveURL(new RegExp(`/(mfa/setup|o/${slug})`));
  await gotoAsOfficer(page, `/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Every year" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  await gotoAsOfficer(page, `/o/${slug}/settings`);
  await page.getByLabel("Email address").fill(treasurerEmail);
  await page.getByRole("radio", { name: /Treasurer/ }).check();
  await page.getByRole("button", { name: "Send invitation" }).click();
  await expect(page.getByRole("status").filter({ hasText: `Invitation queued for ${treasurerEmail}` })).toBeVisible();

  const owner = page.context();
  const [org] = await selectAsUser<{ id: string }>(owner, `organizations?select=id&slug=eq.${slug}`);
  const [level] = await selectAsUser<{ id: string }>(owner, `membership_levels?select=id&org_id=eq.${org.id}`);
  const memberNos: Record<keyof typeof people, string> = { due: "", grace: "", lapsed: "" };
  for (const key of Object.keys(people) as (keyof typeof people)[]) {
    const person = people[key];
    const [created] = await writeAsUser<{ id: string }>(owner, "POST", "members", {
      org_id: org.id,
      level_id: level.id,
      email: person.email,
      full_name: person.name,
    });
    const filter = `members?id=eq.${created.id}`;
    const [current] = await selectAsUser<{ status: string }>(owner, `${filter}&select=status`);
    if (current.status === "applied") await writeAsUser(owner, "PATCH", filter, { status: "pending_payment" });
    const [active] = await writeAsUser<{ member_no: string }>(owner, "PATCH", filter, {
      status: "active",
      joined_on: addDays(today, -400),
      expires_on: person.expiresOn,
    });
    memberNos[key] = active.member_no;
  }
  await rpcAsUser(owner, "run_org_renewals", { org: org.id });

  const regionNames = [/^Due in the next 30 days/, /^In grace period/, /^Lapsed this month/];
  for (const viewport of [
    { name: "375px", width: 375, height: 812 },
    { name: "1440px", width: 1440, height: 900 },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await gotoAsOfficer(page, `/o/${slug}/renewals/board`);

    const regions = regionNames.map((name) => page.getByRole("region", { name }));
    for (const region of regions) await expect(region.getByRole("heading", { level: 2 })).toContainText(/1\s*member/);
    await expect(regions[0].getByRole("listitem", { name: people.due.name })).toContainText(memberNos.due);
    await expect(regions[0].getByRole("listitem", { name: people.due.name })).toContainText("Regular");
    await expect(regions[0].getByRole("listitem", { name: people.due.name })).toContainText(formatPlainDate(people.due.expiresOn));
    await expect(regions[0].getByRole("listitem", { name: people.due.name })).toContainText("₱500.00");
    await expect(regions[1].getByRole("listitem", { name: people.grace.name })).toContainText(formatPlainDate(people.grace.expiresOn));
    await expect(regions[2].getByRole("listitem", { name: people.lapsed.name })).toContainText(memberNos.lapsed);

    const boxes = await Promise.all(regions.map((region) => region.boundingBox()));
    if (viewport.width === 375) {
      // Stacked: same column, one below the other; each count is in its own heading.
      expect(boxes[1]!.y).toBeGreaterThan(boxes[0]!.y + boxes[0]!.height - 1);
      expect(boxes[2]!.y).toBeGreaterThan(boxes[1]!.y + boxes[1]!.height - 1);
      expect(Math.abs(boxes[0]!.x - boxes[2]!.x)).toBeLessThan(2);
      for (const region of regions) {
        await region.getByRole("heading", { level: 2 }).scrollIntoViewIfNeeded();
        await expect(region.getByRole("heading", { level: 2 })).toBeInViewport();
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(1);
    } else {
      expect(Math.abs(boxes[0]!.y - boxes[2]!.y)).toBeLessThan(2);
    }
    await expectNoSeriousAxeIssues(page, testInfo, `board-${viewport.name}`);

    // The button names its audience and asks first; Cancel queues nothing.
    const button = page.getByRole("button", { name: "Send reminder to 1 member in grace" });
    await button.click();
    const dialog = page.getByRole("alertdialog", { name: "Send renewal reminders?" });
    await expect(dialog).toContainText("1 member in grace");
    await expectNoSeriousAxeIssues(page, testInfo, `dialog-${viewport.name}`);
    if (viewport.width === 375) {
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(button).toBeFocused();
    } else {
      await dialog.getByRole("button", { name: "Send reminder to 1 member in grace" }).click();
      await expect(regions[1].getByRole("status")).toContainText("1 reminder email queued for the member in grace.");
    }
  }

  const reminders = await selectAsUser<{ to_email: string; status: string }>(
    owner,
    `outbox?select=to_email,status&org_id=eq.${org.id}&template=eq.renewal.board_reminder`,
  );
  expect(reminders).toEqual([{ to_email: people.grace.email, status: "queued" }]);

  // Treasurer: the board read-only (no send buttons).
  const treasurerSide = await browser.newContext();
  const treasurer = await treasurerSide.newPage();
  await signIn(treasurer, treasurerEmail);
  await gotoAsOfficer(treasurer, `/o/${slug}/renewals/board`);
  await expect(treasurer.getByRole("region", { name: /^In grace period/ })).toContainText(people.grace.name);
  await expect(treasurer.getByText("Only owners and admins can send reminders.")).toBeVisible();
  await expect(treasurer.getByRole("button", { name: /Send reminder/ })).toHaveCount(0);
  await treasurerSide.close();

  // Member: 403, no board data.
  const memberSide = await browser.newContext();
  const member = await memberSide.newPage();
  await signIn(member, people.due.email);
  await member.goto(`/o/${slug}/renewals/board`);
  await expect(member.getByRole("heading", { name: "403 · Access denied" })).toBeVisible();
  await expect(member.locator("body")).not.toContainText(people.grace.name);
  await memberSide.close();
});
