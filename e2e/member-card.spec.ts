import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { completeOfficerMfa, fillLevelForm, rpcAsUser, selectAsUser, signIn } from "./helpers";

/*
 * MEM-08 main flow (MEM-08-3): a member signs in, downloads their membership card as a PNG, and a
 * signed-out visitor opens the card's verify URL and sees Active.
 *
 * Setup: an owner creates an org and a level, a visitor applies with the member's email, the owner
 * approves, and the owner marks the member active (payments have no page yet, so this goes through
 * change_member_status() over the REST API as the owner, RLS applying). The member then signs in
 * with the same email, which links the membership to their account.
 * Fake data only: a fresh @example.com owner, org and member per run.
 */

/** jsQR's browser build (devDependency), loaded into the page to read the PNG's QR code. */
const jsQrPath = join(process.cwd(), "node_modules", "jsqr", "dist", "jsQR.js");

test("member downloads the card PNG and a signed-out visitor verifies it as Active", async ({ page, browser, baseURL }) => {
  const run = Date.now().toString(36);
  const slug = `e2e-card-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const member = { name: `Mara Prueba ${run}`, email: `e2e.member.${run}@${domain}` };

  // Owner: a new org and a yearly level that needs officer review.
  await signIn(page, `e2e.card.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Card Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await completeOfficerMfa(page);
  await expect(page).toHaveURL(new RegExp(`/o/${slug}`));

  await page.goto(`/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Yearly", approval: "Officer review" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();

  // The future member applies (signed out) with the email they will sign in with.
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

  // Owner approves, then records the member as active (dues paid).
  await page.goto(`/o/${slug}/applications`);
  await page.getByRole("button", { name: `Approve ${member.name}` }).click();
  const confirm = page.getByRole("alertdialog", { name: `Approve ${member.name}?` });
  await confirm.getByRole("button", { name: "Approve", exact: true }).click();
  const banner = page.getByRole("status").filter({ hasText: `${member.name} approved as member` });
  await expect(banner).toBeVisible();
  const memberNo = (await banner.innerText()).match(/member ([A-Z]+-\d{5})/)?.[1];
  expect(memberNo).toBeDefined();

  const [row] = await selectAsUser<{ id: string }>(page.context(), `members?select=id&member_no=eq.${memberNo}`);
  await rpcAsUser(page.context(), "change_member_status", { member: row.id, new_status: "active", reason: "E2E: dues paid" });

  // The member signs in and downloads the card.
  const memberContext = await browser.newContext({ acceptDownloads: true });
  const memberPage = await memberContext.newPage();
  await signIn(memberPage, member.email);
  await memberPage.goto("/card");
  const card = memberPage.getByTestId("membership-card");
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("alt", new RegExp(`member number ${memberNo}`));

  const downloadStarted = memberPage.waitForEvent("download");
  await memberPage.getByRole("button", { name: "Download PNG" }).click();
  const download = await downloadStarted;
  expect(download.suggestedFilename()).toMatch(new RegExp(`${memberNo}.*\\.png$`, "i"));
  const png = await readFile((await download.path())!);

  // A real PNG at 2x the card size (1712 x 1080).
  expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1712, 1080]);

  // Read the QR code from the downloaded PNG, as a phone camera would.
  await memberPage.addScriptTag({ path: jsQrPath });
  const qrText = await memberPage.evaluate(async (base64) => {
    const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data, width, height } = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const decode = (window as unknown as { jsQR: (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null }).jsQR;
    return decode(data, width, height)?.data ?? null;
  }, png.toString("base64"));
  expect(qrText).not.toBeNull();
  const verifyUrl = new URL(qrText!);
  expect(verifyUrl.pathname).toBe(`/o/${slug}/verify/${memberNo}`);
  await memberContext.close();

  // A signed-out visitor opens the verify URL from the QR code.
  const visitor = await browser.newContext();
  const verify = await visitor.newPage();
  await verify.goto(new URL(verifyUrl.pathname, baseURL).toString());
  await expect(verify.getByTestId("verify-status")).toHaveText("Active");
  await expect(verify.getByTestId("verify-name")).toHaveText(member.name);
  await expect(verify.getByTestId("verify-level")).toHaveText("Regular");
  // Only name, level and status: no email, no expiry date.
  await expect(verify.locator("body")).not.toContainText(member.email);
  await expect(verify.locator("body")).not.toContainText(/valid until|expires/i);
  await visitor.close();
});
