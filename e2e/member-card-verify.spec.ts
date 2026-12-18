import { join } from "node:path";
import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import { rpcAsUser, selectAsUser, signIn } from "./helpers";
import {
  DOMAIN,
  PHONE,
  PNG_1PX,
  applyToJoin,
  approveApplication,
  createLevel,
  createOrg,
  fakeIp,
  gotoAsOfficer,
  newActor,
  newVisitor,
  runId,
  type Actor,
} from "./journey-helpers";

/*
 * JOURNEYS.md, journey 5: "Member downloads the QR card and the public verify page shows status"
 * (MEM-08, MEM-01, MEM-02). One test per journey step, run in order.
 *
 * Set-up (not a journey step): Ana's club with a logo and brand colour and a yearly level; three
 * fake applicants approved, with their first invoice waived so they are Active: Carla (batch
 * 2010), Eli (who browses the directory in step 8) and Fe (never opts in to the directory).
 * Every signed-out visitor sends its own TEST-NET client IP, so the verify page's per-IP limit
 * (30 lookups per 10 minutes) only trips in step 6, which uses an IP of its own.
 * Fake data only: the JOURNEYS.md cast with a run suffix, a fresh org per run.
 */

const run = runId();
const org = { name: `Batch 2010 Alumni Club ${run}`, slug: `batch-2010-alumni-${run}` };
const BRAND = "#7c3aed";
const carla = { name: `Carla Santos ${run}`, email: `carla.member.${run}@${DOMAIN}`, level: "Regular", phone: "+63 917 555 0123" };
const eli = { name: `Eli Halimbawa ${run}`, email: `eli.member.${run}@${DOMAIN}`, level: "Regular" };
const fe = { name: `Fe Pagsubok ${run}`, email: `fe.member.${run}@${DOMAIN}`, level: "Regular" };
/** Seed org from supabase/seed.sql: "another org" for step 5. */
const OTHER_ORG_SLUG = "sample-alumni";
/** jsQR's browser build (devDependency), loaded into the page to read the PNG's QR code. */
const JSQR_PATH = join(process.cwd(), "node_modules", "jsqr", "dist", "jsQR.js");

/** The card SVG behind the card image (a data: URL). */
async function cardSvg(page: Page): Promise<string> {
  const src = (await page.getByTestId("membership-card").getAttribute("src")) ?? "";
  const [, encoded = ""] = src.split(",", 2);
  return src.includes(";base64,") ? Buffer.from(encoded, "base64").toString("utf8") : decodeURIComponent(encoded);
}

test.describe.configure({ mode: "serial" });

test.describe("@journey 5. Member downloads the QR card and the public verify page shows status", () => {
  let ana: Actor;
  let carlaActor: Actor;
  let carlaMemberId = "";
  let memberNo = "";
  let verifyPath = "";

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    ana = await newActor(browser, `ana.owner.${run}@${DOMAIN}`);
    carlaActor = await newActor(browser, carla.email, PHONE);

    await createOrg(ana, org);
    await gotoAsOfficer(ana, `/o/${org.slug}/settings`);
    const branding = ana.page.locator("form", { has: ana.page.getByLabel("Logo") });
    await branding.getByLabel("Logo").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_1PX });
    await branding.getByLabel("Brand colour", { exact: true }).fill(BRAND);
    await branding.getByRole("button", { name: "Save changes" }).click();
    await expect(ana.page.getByTestId("org-banner").getByRole("img", { name: `${org.name} logo` })).toBeVisible();
    await createLevel(ana, org.slug, { name: "Regular", dues: "500", period: "Every year", approval: "Officer review" });

    for (const person of [carla, eli, fe]) {
      await applyToJoin(browser, org.slug, person);
      const { memberNo: number } = await approveApplication(ana, org.slug, person.name);
      const [member] = await selectAsUser<{ id: string }>(ana.context, `members?select=id&member_no=eq.${number}`);
      const [invoice] = await selectAsUser<{ id: string }>(ana.context, `invoices?select=id&member_id=eq.${member.id}&status=eq.open`);
      await rpcAsUser(ana.context, "waive_invoice", { invoice: invoice.id, reason: "E2E: first year sponsored" });
      if (person === carla) {
        memberNo = number;
        carlaMemberId = member.id;
      }
    }

    // Carla's batch, for the directory in step 8.
    await gotoAsOfficer(ana, `/o/${org.slug}/members/${carlaMemberId}/edit`);
    const details = ana.page.locator("form", { has: ana.page.getByLabel("Batch (optional)") });
    await details.getByLabel("Batch (optional)").fill("2010");
    await details.getByRole("button", { name: /^Save/ }).click();
    await expect(ana.page).toHaveURL(new RegExp(`/members/${carlaMemberId}(\\?|$)`));

    await signIn(carlaActor.page, carla.email);
  });

  test.afterAll(async () => {
    await ana?.context.close();
    await carlaActor?.context.close();
  });

  test("Step 1: on her phone, Carla's card shows the org logo and colour, her name, number, level, expiry and a QR code", async () => {
    const page = carlaActor.page;
    await page.goto("/");
    await page.getByRole("link", { name: "Membership card" }).first().click();
    await expect(page).toHaveURL(/\/card(#.*)?$/);

    const card = page.getByTestId("membership-card");
    await expect(card).toBeVisible();
    const alt = (await card.getAttribute("alt")) ?? "";
    for (const text of [org.name, carla.name, memberNo, "Regular"]) expect(alt).toContain(text);
    expect(alt).toMatch(/valid until/i);

    const svg = await cardSvg(page);
    expect(svg.toLowerCase()).toContain(BRAND);
    expect(svg).toMatch(/<image href="data:image\/png;base64,/); // the logo
    expect(svg).toContain(carla.name);
    expect(svg).toContain(memberNo);
    expect(svg).toMatch(/<path|<rect/); // QR modules
  });

  test("Step 2: she downloads the card: a PNG that matches the screen and whose QR code a phone can read", async () => {
    const page = carlaActor.page;
    const started = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download PNG" }).click();
    const download = await started;
    expect(download.suggestedFilename()).toMatch(new RegExp(`${memberNo}.*\\.png$`, "i"));
    const png = await readFile((await download.path())!);
    expect(png.subarray(0, 8)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    // The on-screen card at 2x: same 1712 x 1080 proportions as the SVG.
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1712, 1080]);

    await page.addScriptTag({ path: JSQR_PATH });
    const qrText = await page.evaluate(async (base64) => {
      const bitmap = await createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      const { data, width, height } = context.getImageData(0, 0, bitmap.width, bitmap.height);
      const decode = (window as unknown as { jsQR: (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null }).jsQR;
      return decode(data, width, height)?.data ?? null;
    }, png.toString("base64"));
    expect(qrText).not.toBeNull();
    verifyPath = new URL(qrText!).pathname;
    expect(verifyPath).toBe(`/o/${org.slug}/verify/${memberNo}`);
  });

  test("Step 3: signed out, the QR link shows only her name, level and Active", async ({ browser }) => {
    const visitor = await newVisitor(browser);
    try {
      await visitor.page.goto(verifyPath);
      await expect(visitor.page.getByTestId("verify-status")).toHaveText("Active");
      await expect(visitor.page.getByTestId("verify-name")).toHaveText(carla.name);
      await expect(visitor.page.getByTestId("verify-level")).toHaveText("Regular");
      const body = visitor.page.locator("body");
      await expect(body).not.toContainText(carla.email);
      await expect(body).not.toContainText(/valid until|expires|expiry/i);
      await expect(body).not.toContainText(/₱|INV-|OR-\d|payment/i);
    } finally {
      await visitor.context.close();
    }
  });

  test("Step 4: a random member number shows 'No member found'", async ({ browser }) => {
    const visitor = await newVisitor(browser);
    try {
      await visitor.page.goto(`/o/${org.slug}/verify/${memberNo.replace(/\d{5}$/, "98765")}`);
      await expect(visitor.page.getByText("No member found")).toBeVisible();
      await expect(visitor.page.locator("body")).not.toContainText(carla.name);
    } finally {
      await visitor.context.close();
    }
  });

  test("Step 5: her number under another org's slug shows 'No member found'", async ({ browser }) => {
    const visitor = await newVisitor(browser);
    try {
      await visitor.page.goto(`/o/${OTHER_ORG_SLUG}/verify/${memberNo}`);
      await expect(visitor.page.getByText("No member found")).toBeVisible();
      await expect(visitor.page.locator("body")).not.toContainText(carla.name);
    } finally {
      await visitor.context.close();
    }
  });

  test("Step 6: many quick verify requests from one browser end in a 'try again later' message", async ({ browser }) => {
    const visitor = await newVisitor(browser, { ip: fakeIp() });
    try {
      // 30 lookups per IP per 10-minute window are allowed. Keep asking until the limit shows (a
      // window can end mid-loop, which resets the count once), but never more than 3 windows' worth.
      let requests = 0;
      for (; requests < 90; requests += 1) {
        const response = await visitor.context.request.get(verifyPath);
        if ((await response.text()).includes("Too many checks")) break;
      }
      expect(requests, "requests answered before the limit").toBeGreaterThanOrEqual(15);
      expect(requests, "the limit was reached").toBeLessThan(90);
      await visitor.page.goto(verifyPath);
      await expect(visitor.page.getByText(/Too many checks/)).toBeVisible();
      await expect(visitor.page.locator("body")).toContainText(/try again later|again in|wait/i);
      await expect(visitor.page.getByTestId("verify-name")).toHaveCount(0);
    } finally {
      await visitor.context.close();
    }
  });

  test("Step 7: she adds a photo and her phone number; the photo shows on her dashboard and 'abc' is refused as a phone", async () => {
    const page = carlaActor.page;
    await page.goto("/profile");
    await page.getByLabel(/Upload a photo|Replace photo/).setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG_1PX });
    await page.getByRole("button", { name: "Upload photo" }).click();
    await expect(page.getByRole("button", { name: "Remove photo" })).toBeVisible();

    const details = page.locator("form", { has: page.getByLabel("Mobile or phone number") });
    await details.getByLabel(/Display name/).fill(carla.name);
    await details.getByLabel("Mobile or phone number").fill("abc");
    await details.getByRole("button", { name: "Save changes" }).click();
    await expect(details.getByLabel("Mobile or phone number")).toHaveAttribute("aria-invalid", "true");
    const [unchanged] = await selectAsUser<{ phone: string | null }>(carlaActor.context, `profiles?select=phone&email=eq.${encodeURIComponent(carla.email)}`);
    expect(unchanged.phone).toBeNull();

    await details.getByLabel(/Display name/).fill(carla.name);
    await details.getByLabel("Mobile or phone number").fill(carla.phone);
    await details.getByRole("button", { name: "Save changes" }).click();
    await expect(details.getByLabel("Mobile or phone number")).not.toHaveAttribute("aria-invalid", "true");
    await expect.poll(async () => (await selectAsUser<{ phone: string | null }>(carlaActor.context, `profiles?select=phone&email=eq.${encodeURIComponent(carla.email)}`))[0].phone).toBe(carla.phone);

    await page.goto("/");
    const photo = page.locator("main img").first();
    await expect(photo).toBeVisible();
    expect(await photo.getAttribute("src")).toMatch(/\/storage\/v1\/object\/sign\/member-photos\//);
    await expect(page.locator("main")).toContainText(carla.phone);
  });

  test("Step 7 (card): the new photo shows on her membership card", async () => {
    test.info().annotations.push({ type: "issue", description: "https://github.com/thinkbit/membership-system/issues/111" });
    test.fail(true, "Open bug #111: the membership card does not show the member's photo");
    await carlaActor.page.goto("/card");
    const svg = await cardSvg(carlaActor.page);
    // The logo is one <image>; the member photo would be a second one.
    expect(svg.match(/<image /g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  test("Step 8: with the directory on and Carla opted in with her batch only, other members see her batch only; Fe never appears", async ({ browser }) => {
    // Ana turns the directory on.
    await gotoAsOfficer(ana, `/o/${org.slug}/settings`);
    const directoryForm = ana.page.locator("form", { has: ana.page.getByLabel("Turn on the member directory") });
    await directoryForm.getByLabel("Turn on the member directory").check();
    await directoryForm.getByRole("button", { name: "Save changes" }).click();
    await expect(directoryForm.getByLabel("Turn on the member directory")).toBeChecked();

    // Carla opts in and ticks only her batch.
    await carlaActor.page.goto(`/memberships/${carlaMemberId}/directory/settings`);
    await carlaActor.page.getByLabel(/List me in the .* member directory/).check();
    const fields = carlaActor.page.getByRole("group", { name: "Details to show with your name" });
    for (const box of await fields.getByRole("checkbox").all()) await box.uncheck();
    await fields.getByRole("checkbox", { name: /^Batch/ }).check();
    await carlaActor.page.getByRole("button", { name: "Save changes" }).click();
    await expect(carlaActor.page.getByRole("status").or(carlaActor.page.getByRole("alert")).first()).toBeVisible();

    // Eli, another member in good standing, browses the directory.
    const eliActor = await newActor(browser, eli.email);
    try {
      await signIn(eliActor.page, eli.email);
      const [eliMember] = await selectAsUser<{ id: string }>(eliActor.context, `members?select=id&email=eq.${encodeURIComponent(eli.email)}`);
      await eliActor.page.goto(`/memberships/${eliMember.id}/directory`);
      const entry = eliActor.page.getByRole("listitem").filter({ hasText: carla.name });
      await expect(entry).toHaveCount(1);
      await expect(entry).toContainText("2010");
      for (const hidden of [carla.email, carla.phone, memberNo, "Regular"]) await expect(entry).not.toContainText(hidden);
      await expect(eliActor.page.locator("main")).not.toContainText(fe.name);
    } finally {
      await eliActor.context.close();
    }

    // The public directory never lists members who did not opt in either.
    const visitor = await newVisitor(browser);
    try {
      await visitor.page.goto(`/o/${org.slug}/directory`);
      await expect(visitor.page.getByRole("listitem").filter({ hasText: carla.name })).toContainText("2010");
      await expect(visitor.page.locator("main")).not.toContainText(fe.name);
      await expect(visitor.page.locator("main")).not.toContainText(carla.email);
    } finally {
      await visitor.context.close();
    }
  });
});
