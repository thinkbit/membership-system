import { expect, test, type Page } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, rpcAsUser, selectAsUser, signIn } from "./helpers";

/*
 * MEM-09 main flow (MEM-09-3): an owner writes an announcement to a level with 3 members, sees a
 * recipient count of 3 before sending, sends it, and finds exactly 3 queued outbox rows (also after
 * submitting the same form again). A member of another level is not counted, and a segment with
 * 0 recipients turns Send off. Members are added with import_members() over the REST API as the
 * owner (RLS applying). Fake data only: a fresh @example.com owner, org and members per run.
 */

async function gotoAsOfficer(page: Page, path: string) {
  await page.goto(path);
  if (new URL(page.url()).pathname.startsWith("/mfa/setup")) {
    await completeOfficerMfa(page);
    await page.goto(path);
  }
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}

async function createLevel(page: Page, slug: string, name: string) {
  await gotoAsOfficer(page, `/o/${slug}/levels/new`);
  await fillLevelForm(page, { name, dues: "500", period: "Yearly" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();
}

test("owner sends an announcement to a 3-member level and finds 3 outbox rows", async ({ page, browser }) => {
  const run = Date.now().toString(36);
  const slug = `e2e-mem09a-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

  await signIn(page, `mem09.ann.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Announce Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));
  await createLevel(page, slug, "Gold");
  await createLevel(page, slug, "Silver");

  const owner = page.context();
  const [org] = await selectAsUser<{ id: string }>(owner, `organizations?select=id&slug=eq.${slug}`);
  const levels = await selectAsUser<{ id: string; name: string }>(owner, `membership_levels?select=id,name&org_id=eq.${org.id}`);
  const gold = levels.find((l) => l.name === "Gold")!.id;
  const silver = levels.find((l) => l.name === "Silver")!.id;
  const member = (n: number, level: string) => ({
    full_name: `Ann Prueba ${n} ${run}`,
    email: `mem09.ann.${n}.${run}@${domain}`,
    level_id: level,
    status: "active",
    joined_on: "2026-01-01",
    expires_on: "2026-12-31",
    batch: "2010",
  });
  await rpcAsUser(owner, "import_members", {
    p_org: org.id,
    p_rows: [member(1, gold), member(2, gold), member(3, gold), member(4, silver)],
  });

  // Compose: pick Gold; the count before sending is 3 (the Silver member is not counted).
  await gotoAsOfficer(page, `/o/${slug}/announcements`);
  await expect(page.getByRole("heading", { name: "No announcements sent yet" })).toBeVisible();
  await page.getByRole("link", { name: "Create announcement" }).click();
  await page.getByLabel("Subject").fill(`Gold dinner ${run}`);
  await page.getByLabel("Announcement text").fill("Hi {{name}}, dinner for {{level}} members on Friday.");
  await expect(page.getByText("Recipients: 4 members")).toBeVisible();
  await page.getByRole("checkbox", { name: "Gold" }).check();
  await expect(page.getByText("Recipients: 3 members")).toBeVisible();

  // A segment with 0 recipients turns Send off.
  await page.getByRole("checkbox", { name: "Lapsed" }).check();
  await expect(page.getByText("Recipients: No members")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await page.getByRole("checkbox", { name: "Lapsed" }).uncheck();

  await page.getByRole("button", { name: "Send to 3 members" }).click();
  await page.getByRole("alertdialog", { name: "Send this announcement?" }).getByRole("button", { name: "Send announcement" }).click();
  await expect(page.getByText("Announcement sent to 3 members.")).toBeVisible();

  // Sent log: date, subject, segment and recipient count.
  const log = page.getByRole("table", { name: "Sent announcements" });
  await expect(log).toContainText(`Gold dinner ${run}`);
  await expect(log).toContainText("Level: Gold");
  await expect(log.getByRole("row", { name: new RegExp(`Gold dinner ${run}`) })).toContainText("3");

  // Exactly 3 queued outbox rows, one per Gold member, rendered for each.
  const [announcement] = await selectAsUser<{ id: string; recipient_count: number; sent_at: string }>(
    owner,
    `announcements?select=id,recipient_count,sent_at&org_id=eq.${org.id}`,
  );
  expect(announcement.recipient_count).toBe(3);
  expect(announcement.sent_at).toBeTruthy();
  const outboxPath = `outbox?select=to_email,status,payload&org_id=eq.${org.id}&template=eq.announcement`;
  const rows = await selectAsUser<{ to_email: string; status: string; payload: { text: string } }>(owner, outboxPath);
  expect(rows.map((r) => r.to_email).sort()).toEqual([1, 2, 3].map((n) => `mem09.ann.${n}.${run}@${domain}`));
  expect(rows.every((r) => r.status === "queued")).toBe(true);
  expect(rows.map((r) => r.payload.text)).toContain(`Hi Ann Prueba 1 ${run}, dinner for Gold members on Friday.`);

  // Sending the same announcement again does not double the rows.
  const again = await rpcAsUser<unknown>(owner, "send_announcement", { p_announcement: announcement.id }).catch((e: Error) => e);
  expect(again).toBeInstanceOf(Error);
  expect(await selectAsUser(owner, outboxPath)).toHaveLength(3);

  // The outbox viewer lists them.
  await page.goto(`/o/${slug}/outbox`);
  await expect(page.getByRole("table", { name: "Emails in the outbox" }).getByRole("row", { name: /Announcement/ })).toHaveCount(3);

  // Members: a Gold member reads it in the portal (as written for them); the Silver member does not see it.
  for (const [n, sees] of [
    [1, true],
    [4, false],
  ] as const) {
    const context = await browser.newContext();
    const memberPage = await context.newPage();
    await signIn(memberPage, `mem09.ann.${n}.${run}@${domain}`);
    await memberPage.goto("/announcements");
    if (sees) {
      await expect(memberPage.getByRole("heading", { name: `Gold dinner ${run}` })).toBeVisible();
      await expect(memberPage.getByText(`Hi Ann Prueba ${n} ${run}, dinner for Gold members on Friday.`)).toBeVisible();
    } else {
      await expect(memberPage.getByRole("heading", { name: "No announcements yet" })).toBeVisible();
    }
    await context.close();
  }
});
