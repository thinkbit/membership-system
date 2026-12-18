import { expect, test } from "@playwright/test";

import { selectAsUser, signIn } from "./helpers";
import {
  DOMAIN,
  PHONE,
  applyToJoin,
  approveApplication,
  centavos,
  confirmPayment,
  createLevel,
  createOrg,
  downloadText,
  gotoAsOfficer,
  inviteOfficer,
  kpiValue,
  newActor,
  runId,
  sendProof,
  statusCount,
  useAnniversaryYear,
  type Actor,
} from "./journey-helpers";

/*
 * JOURNEYS.md, journey 3: "First invoice paid by GCash, treasurer confirms, receipt issued"
 * (MEM-06, MEM-08, MEM-05, MEM-09, MEM-10). One test per journey step, run in order.
 *
 * Set-up (not a journey step): Ana's club with a ₱1,200.00 yearly level (anniversary year, so the
 * first invoice is the full dues), Ben invited as treasurer, and two approved applicants: Carla and
 * Eli, another fake member. Step 3 uses Eli's open invoice, because Carla's form is replaced by
 * "Waiting for review" once she has sent her proof in step 2; step 8 is Eli reusing her reference.
 * Fake data only: the JOURNEYS.md cast with a run suffix, a fresh org per run.
 */

const run = runId();
const org = { name: `Batch 2010 Alumni Club ${run}`, slug: `batch-2010-alumni-${run}` };
const carla = { name: `Carla Santos ${run}`, email: `carla.member.${run}@${DOMAIN}`, level: "Regular" };
const eli = { name: `Eli Halimbawa ${run}`, email: `eli.member.${run}@${DOMAIN}`, level: "Regular" };
const REFERENCE = "GC-0000123456";
const DUES = { text: "₱1,200.00", centavos: 120_000 };

test.describe.configure({ mode: "serial" });

test.describe("@journey 3. First invoice paid by GCash, treasurer confirms, receipt issued", () => {
  let ana: Actor;
  let ben: Actor;
  let carlaActor: Actor;
  let eliActor: Actor;
  let orgId = "";
  let carlaInvoice = "";
  let eliInvoice = "";
  let receiptNo = "";
  const before = { month: 0, active: 0 };

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    ana = await newActor(browser, `ana.owner.${run}@${DOMAIN}`);
    ben = await newActor(browser, `ben.treasurer.${run}@${DOMAIN}`);
    carlaActor = await newActor(browser, carla.email, PHONE);
    eliActor = await newActor(browser, eli.email, PHONE);

    await createOrg(ana, org);
    await createLevel(ana, org.slug, { name: "Regular", dues: "1200", period: "Every year", approval: "Officer review" });
    await useAnniversaryYear(ana, org.slug);
    await inviteOfficer(ana, org.slug, ben.email, "Treasurer");
    orgId = (await selectAsUser<{ id: string }>(ana.context, `organizations?select=id&slug=eq.${org.slug}`))[0].id;

    await applyToJoin(browser, org.slug, carla);
    await applyToJoin(browser, org.slug, eli);
    carlaInvoice = (await approveApplication(ana, org.slug, carla.name)).invoiceNo;
    eliInvoice = (await approveApplication(ana, org.slug, eli.name)).invoiceNo;

    // The dashboard before the payment, for step 9.
    await gotoAsOfficer(ana, `/o/${org.slug}/dashboard`);
    before.month = centavos(await kpiValue(ana.page, "Dues collected this month"));
    before.active = await statusCount(ana.page, "Active");

    await signIn(carlaActor.page, carla.email);
    await signIn(eliActor.page, eli.email);
  });

  test.afterAll(async () => {
    for (const actor of [ana, ben, carlaActor, eliActor]) await actor?.context.close();
  });

  test("Step 1: on her phone, Carla's dashboard shows Pending payment and the open invoice with number, ₱ amount and due date", async () => {
    const page = carlaActor.page;
    await page.goto("/");
    const main = page.locator("main");
    await expect(main).toContainText("Pending payment");
    await expect(main).toContainText(DUES.text);
    await expect(main).toContainText("1 open invoice");

    await page.getByRole("link", { name: /View open invoices/ }).click();
    await expect(page.locator("main")).toContainText(carlaInvoice);
    await expect(page.locator("main")).toContainText(DUES.text);
    await expect(page.locator("main")).toContainText(/Due (\w{3} \d{1,2}, \d{4}|\d{1,2} \w{3} \d{4})/);
  });

  test("Step 2: she pays with GCash, reference GC-0000123456 and a screenshot; it waits for review and the invoice stays open", async () => {
    await carlaActor.page.goto("/invoices");
    const item = await sendProof(carlaActor, carlaInvoice, { method: "GCash", reference: REFERENCE });
    const status = item.getByRole("status");
    await expect(status).toContainText("Waiting for review");
    await expect(status).toContainText(REFERENCE);

    const [invoice] = await selectAsUser<{ status: string }>(carlaActor.context, `invoices?select=status&invoice_no=eq.${carlaInvoice}&org_id=eq.${orgId}`);
    expect(invoice.status).toBe("open");
  });

  test("Step 3: a 10 MB file or a .exe is refused with a clear message", async () => {
    const page = eliActor.page;
    await page.goto("/invoices");
    const item = page.getByRole("listitem", { name: `Invoice ${eliInvoice}` });
    const picker = item.getByLabel(/Choose (screenshot or file|a different file)/);
    const send = item.getByRole("button", { name: `Send proof for ${eliInvoice}` });

    await picker.setInputFiles({ name: "huge.png", mimeType: "image/png", buffer: Buffer.alloc(10 * 1024 * 1024, 1) });
    await expect(item).toContainText("The file must be 5 MB or smaller.");
    await expect(send).toBeDisabled();

    await picker.setInputFiles({ name: "gcash.exe", mimeType: "application/x-msdownload", buffer: Buffer.from("MZ fake program") });
    await expect(item).toContainText("Upload a JPG or PNG screenshot, or a PDF.");
    await expect(send).toBeDisabled();

    const payments = await selectAsUser(eliActor.context, `payments?select=id&org_id=eq.${orgId}`);
    expect(payments).toHaveLength(0);
  });

  test("Step 4: Ben's payments queue shows Carla's proof image, amount, method and reference", async () => {
    await signIn(ben.page, ben.email);
    await gotoAsOfficer(ben, `/o/${org.slug}/payments`);
    const queueItem = ben.page.getByRole("listitem").filter({ hasText: REFERENCE });
    await expect(queueItem).toBeVisible();
    await expect(queueItem).toContainText(carla.name);
    await expect(queueItem).toContainText(DUES.text);
    await expect(queueItem).toContainText("GCash");
    await expect(queueItem.getByRole("img")).toBeVisible();
  });

  test("Step 5: Ben confirms; the invoice is Paid, Carla is Active with an expiry date, and the confirmation records Ben and the time", async () => {
    const started = Date.now();
    receiptNo = await confirmPayment(ben, org.slug, { reference: REFERENCE, invoiceNo: carlaInvoice, memberName: carla.name, amount: DUES.text });

    const [invoice] = await selectAsUser<{ status: string }>(ben.context, `invoices?select=status&invoice_no=eq.${carlaInvoice}&org_id=eq.${orgId}`);
    expect(invoice.status).toBe("paid");
    const [member] = await selectAsUser<{ status: string; expires_on: string | null }>(
      ben.context,
      `members?select=status,expires_on&org_id=eq.${orgId}&email=eq.${encodeURIComponent(carla.email)}`,
    );
    expect(member.status).toBe("active");
    expect(member.expires_on).not.toBeNull();

    const [benProfile] = await selectAsUser<{ id: string }>(ben.context, `profiles?select=id&email=eq.${encodeURIComponent(ben.email)}`);
    const [payment] = await selectAsUser<{ status: string; confirmed_by: string; confirmed_at: string }>(
      ben.context,
      `payments?select=status,confirmed_by,confirmed_at&org_id=eq.${orgId}&reference_no=eq.${REFERENCE}`,
    );
    expect(payment).toMatchObject({ status: "confirmed", confirmed_by: benProfile.id });
    expect(Math.abs(Date.parse(payment.confirmed_at) - started)).toBeLessThan(120_000);
  });

  test("Step 6: Ben opens the receipt: the org's next receipt number and a PDF with the amount in ₱ and 2 decimals", async () => {
    expect(receiptNo).toBe("OR-00001"); // the first receipt of a fresh org
    const [receipt] = await selectAsUser<{ id: string }>(ben.context, `receipts?select=id&org_id=eq.${orgId}&receipt_no=eq.${receiptNo}`);
    const response = await ben.page.request.get(`/o/${org.slug}/receipts/${receipt.id}`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/pdf");
    const pdf = (await response.body()).toString("latin1");
    expect(pdf.startsWith("%PDF-")).toBe(true);
    expect(pdf).toContain(receiptNo);
    expect(pdf).toContain("1,200.00");
  });

  test("Step 7: Carla's dashboard shows Active and no open dues; she downloads the receipt PDF with the same number", async () => {
    const page = carlaActor.page;
    await page.goto("/");
    await expect(page.locator("main")).toContainText("Active");
    await expect(page.locator("main")).toContainText("Nothing to pay");

    await page.goto("/invoices");
    const link = page.getByRole("link", { name: new RegExp(`Receipt ${receiptNo}`) });
    await expect(link).toBeVisible();
    const started = page.waitForEvent("download");
    await link.click();
    const download = await started;
    expect(download.suggestedFilename()).toMatch(new RegExp(`${receiptNo}.*\\.pdf$`, "i"));
    expect(await downloadText(download)).toContain(receiptNo);
  });

  test("Step 8: another member submitting the same GCash reference is refused", async () => {
    const page = eliActor.page;
    await page.goto("/invoices");
    const item = await sendProof(eliActor, eliInvoice, { method: "GCash", reference: REFERENCE });
    await expect(item).toContainText("This reference number was already used for another payment.");
    const payments = await selectAsUser(eliActor.context, `payments?select=id&org_id=eq.${orgId}&status=eq.pending`);
    expect(payments).toHaveLength(0);
  });

  test("Step 9: Ana's dashboard: dues collected this month rose by the paid amount and Active rose by one", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/dashboard`);
    expect(centavos(await kpiValue(ana.page, "Dues collected this month"))).toBe(before.month + DUES.centavos);
    expect(await statusCount(ana.page, "Active")).toBe(before.active + 1);
  });
});
