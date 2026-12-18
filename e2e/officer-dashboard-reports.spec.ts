import { expect, test } from "@playwright/test";

import { rpcAsUser, selectAsUser, signIn } from "./helpers";
import {
  DOMAIN,
  addDays,
  applyToJoin,
  approveApplication,
  centavos,
  confirmPayment,
  createLevel,
  createOrg,
  gotoAsOfficer,
  inviteOfficer,
  kpiValue,
  manilaToday,
  newActor,
  runId,
  sendProof,
  statusCount,
  useAnniversaryYear,
  type Actor,
} from "./journey-helpers";

/*
 * JOURNEYS.md, journey 6: "Officers view the dashboard and reports; platform admin checks across
 * orgs" (MEM-10, MEM-06, MEM-07, MEM-02, MEM-01). One test per journey step, run in order.
 *
 * Set-up (not a journey step), all through the app as officers and members: Ana's club with a
 * ₱1,200.00 yearly level and Ben as treasurer; Carla pays her first invoice by GCash and Ben
 * confirms it (Active, ₱1,200.00 collected); Eli is approved and not paid yet (Pending payment);
 * Fe's first invoice is waived (Active) and Ben issues her three older invoices that are 10, 45
 * and 90 days overdue, one per ageing bucket.
 * Fake data only: the JOURNEYS.md cast with a run suffix, fresh orgs per run.
 */

const run = runId();
const org = { name: `Batch 2010 Alumni Club ${run}`, slug: `batch-2010-alumni-${run}` };
const secondOrg = { name: `Second Sample Club ${run}`, slug: `second-sample-${run}` };
const carla = { name: `Carla Santos ${run}`, email: `carla.member.${run}@${DOMAIN}`, level: "Regular" };
const eli = { name: `Eli Halimbawa ${run}`, email: `eli.member.${run}@${DOMAIN}`, level: "Regular" };
const fe = { name: `Fe Pagsubok ${run}`, email: `fe.member.${run}@${DOMAIN}`, level: "Regular" };
const REFERENCE = `GC-${run.toUpperCase()}`;
const today = manilaToday();
/** Three overdue invoices for Fe: one per ageing bucket. */
const OVERDUE = [
  { bucket: "0-30", daysOverdue: 10, amount: "100", centavos: 10_000 },
  { bucket: "31-60", daysOverdue: 45, amount: "200", centavos: 20_000 },
  { bucket: "over-60", daysOverdue: 90, amount: "300", centavos: 30_000 },
] as const;
const STATUSES = [
  ["active", "Active"],
  ["grace", "Grace period"],
  ["lapsed", "Lapsed"],
  ["pending_payment", "Pending payment"],
] as const;
const PESO = /^₱[\d,]+\.\d{2}$/;
const reportRange = { from: addDays(today, -400), to: addDays(today, 400) };

type Figures = { month: string; year: string; renewals: string; byStatus: Record<string, number> };

test.describe.configure({ mode: "serial" });

test.describe("@journey 6. Officers view the dashboard and reports; platform admin checks across orgs", () => {
  let ana: Actor;
  let ben: Actor;
  let orgId = "";
  let anaFigures: Figures;

  async function figures(actor: Actor): Promise<Figures> {
    await gotoAsOfficer(actor, `/o/${org.slug}/dashboard`);
    const byStatus: Record<string, number> = {};
    for (const [, label] of STATUSES) byStatus[label] = await statusCount(actor.page, label);
    return {
      month: await kpiValue(actor.page, "Dues collected this month"),
      year: await kpiValue(actor.page, "Dues collected this year"),
      renewals: await kpiValue(actor.page, "Renewals due in 30 days"),
      byStatus,
    };
  }

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    ana = await newActor(browser, `ana.owner.${run}@${DOMAIN}`);
    ben = await newActor(browser, `ben.treasurer.${run}@${DOMAIN}`);

    await createOrg(ana, org);
    await createLevel(ana, org.slug, { name: "Regular", dues: "1200", period: "Every year", approval: "Officer review" });
    await useAnniversaryYear(ana, org.slug);
    await inviteOfficer(ana, org.slug, ben.email, "Treasurer");
    orgId = (await selectAsUser<{ id: string }>(ana.context, `organizations?select=id&slug=eq.${org.slug}`))[0].id;

    const invoiceNo: Record<string, string> = {};
    for (const person of [carla, eli, fe]) {
      await applyToJoin(browser, org.slug, person);
      invoiceNo[person.email] = (await approveApplication(ana, org.slug, person.name)).invoiceNo;
    }

    // Carla pays; Ben confirms.
    const carlaActor = await newActor(browser, carla.email);
    await signIn(carlaActor.page, carla.email);
    const item = await sendProof(carlaActor, invoiceNo[carla.email], { method: "GCash", reference: REFERENCE });
    await expect(item.getByRole("status")).toContainText("Waiting for review");
    await carlaActor.context.close();
    await signIn(ben.page, ben.email);
    await confirmPayment(ben, org.slug, { reference: REFERENCE, invoiceNo: invoiceNo[carla.email], memberName: carla.name, amount: "₱1,200.00" });

    // Fe: first invoice waived, then three overdue invoices issued by Ben.
    const [feMember] = await selectAsUser<{ id: string }>(ana.context, `members?select=id&org_id=eq.${orgId}&email=eq.${encodeURIComponent(fe.email)}`);
    const [feFirst] = await selectAsUser<{ id: string }>(ana.context, `invoices?select=id&member_id=eq.${feMember.id}&status=eq.open`);
    await rpcAsUser(ana.context, "waive_invoice", { invoice: feFirst.id, reason: "E2E: first year sponsored" });
    for (const invoice of OVERDUE) {
      await gotoAsOfficer(ben, `/o/${org.slug}/invoices`);
      await ben.page.getByLabel("Member").selectOption(feMember.id);
      await ben.page.getByLabel("Amount (₱)").fill(invoice.amount);
      await ben.page.getByLabel("Due date").fill(addDays(today, -invoice.daysOverdue));
      await ben.page.getByLabel("Period starts").fill(addDays(today, -invoice.daysOverdue - 1));
      await ben.page.getByRole("button", { name: "Issue invoice" }).click();
      await expect(ben.page.getByRole("status").filter({ hasText: /INV-\d{5}/ }).first()).toBeVisible();
    }
    const open = await selectAsUser(ana.context, `invoices?select=id&org_id=eq.${orgId}&member_id=eq.${feMember.id}&status=eq.open`);
    expect(open).toHaveLength(3);
  });

  test.afterAll(async () => {
    await ana?.context.close();
    await ben?.context.close();
  });

  test("Step 1: Ana's dashboard shows members by status, renewals due in 30 days, and dues collected this month and year in ₱ with 2 decimals", async () => {
    anaFigures = await figures(ana);
    expect(anaFigures.month).toMatch(PESO);
    expect(anaFigures.year).toMatch(PESO);
    expect(centavos(anaFigures.month)).toBe(120_000);
    expect(centavos(anaFigures.year)).toBe(120_000);
    expect(anaFigures.renewals).toMatch(/^\d+$/);
    expect(anaFigures.byStatus).toEqual({ Active: 2, "Grace period": 0, Lapsed: 0, "Pending payment": 1 });
  });

  test("Step 2: the counts match the members table filtered by each status", async () => {
    for (const [status, label] of STATUSES) {
      await gotoAsOfficer(ana, `/o/${org.slug}/members?status=${status}`);
      const rows = ana.page.getByRole("table").getByRole("row").filter({ has: ana.page.getByRole("cell") });
      await expect(rows, `members with status ${label}`).toHaveCount(anaFigures.byStatus[label]);
    }
  });

  test("Step 3: the new versus lapsed chart, retention rate and dues ageing show; overdue invoices fall into 0-30, 31-60 and over-60 buckets with ₱ totals", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/dashboard`);
    const chart = ana.page.locator("#flow, section").filter({ hasText: "New and lapsed members" }).first();
    await expect(chart).toBeVisible();
    await expect(ana.page.getByText("Show the numbers as a table")).toBeVisible();
    await expect(ana.page.locator("section").filter({ hasText: "Retention rate" }).first()).toContainText(/%|No renewals were due/);

    for (const invoice of OVERDUE) {
      const bucket = ana.page.locator(`[data-bucket="${invoice.bucket}"]`);
      await expect(bucket.locator("dd").first()).toHaveText(new RegExp(`^₱${(invoice.centavos / 100).toLocaleString("en-PH")}\\.00$`));
      await expect(bucket).toContainText("1 invoice");
    }
    await expect(ana.page.getByText(/Total overdue: ₱600\.00 in 3 invoices/)).toBeVisible();
  });

  test("Step 4: the payments report's collected, outstanding and waived totals match the invoices", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/payments/report?from=${reportRange.from}&to=${reportRange.to}`);
    const total = async (label: string) =>
      centavos(await ana.page.locator("dl > div").filter({ has: ana.page.locator("dt", { hasText: new RegExp(`^${label}$`) }) }).locator("dd").first().innerText());

    const invoices = await selectAsUser<{ status: string; amount_centavos: number }>(ana.context, `invoices?select=status,amount_centavos&org_id=eq.${orgId}`);
    const payments = await selectAsUser<{ amount_centavos: number }>(ana.context, `payments?select=amount_centavos&org_id=eq.${orgId}&status=eq.confirmed`);
    const sum = (rows: { amount_centavos: number }[]) => rows.reduce((acc, row) => acc + row.amount_centavos, 0);
    expect(await total("Collected")).toBe(sum(payments));
    expect(await total("Outstanding")).toBe(sum(invoices.filter((i) => i.status === "open")));
    expect(await total("Waived")).toBe(sum(invoices.filter((i) => i.status === "waived")));
    // Hand-counted: ₱1,200.00 paid; Eli ₱1,200.00 + Fe ₱600.00 open; Fe ₱1,200.00 waived.
    expect([await total("Collected"), await total("Outstanding"), await total("Waived")]).toEqual([120_000, 180_000, 120_000]);
  });

  test("Step 5: the CSV export matches the screen, with 2-decimal amounts and YYYY-MM-DD dates", async () => {
    const response = await ana.page.request.get(`/o/${org.slug}/payments/report/csv?from=${reportRange.from}&to=${reportRange.to}`);
    expect(response.status()).toBe(200);
    const cells = (line: string) => (line.match(/("([^"]|"")*"|[^,]*)(,|$)/g) ?? []).slice(0, -1).map((cell) => cell.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"'));
    const [header, ...rows] = (await response.text()).replace(/^\uFEFF/, "").trim().split("\r\n").map(cells);
    const at = (name: string) => header.indexOf(name);
    const amountColumns = ["Invoice amount (PHP)", "Collected (PHP)", "Outstanding (PHP)", "Waived (PHP)"].map(at);
    const dateColumns = ["Period start", "Period end", "Due date"].map(at);
    expect([...amountColumns, ...dateColumns].every((index) => index >= 0)).toBe(true);

    const total = rows.find((row) => row[0] === "Total")!;
    expect([total[at("Collected (PHP)")], total[at("Outstanding (PHP)")], total[at("Waived (PHP)")]]).toEqual(["1200.00", "1800.00", "1200.00"]);

    const invoiceRows = rows.filter((row) => row[0] !== "Total");
    expect(invoiceRows).toHaveLength(6); // three first invoices and Fe's three overdue ones
    for (const row of invoiceRows) {
      for (const index of amountColumns) expect(row[index]).toMatch(/^\d+\.\d{2}$/);
      for (const index of dateColumns) expect(row[index]).toMatch(/^(\d{4}-\d{2}-\d{2})?$/);
    }
  });

  test("Step 6: Ben sees the same figures; Carla opening the org dashboard lands on her own member dashboard", async ({ browser }) => {
    expect(await figures(ben)).toEqual(anaFigures);

    const carlaActor = await newActor(browser, carla.email);
    try {
      await signIn(carlaActor.page, carla.email);
      await carlaActor.page.goto(`/o/${org.slug}/dashboard`);
      await expect(carlaActor.page).toHaveURL(/\/$/);
      await expect(carlaActor.page.locator("main")).toContainText("Your memberships");
      await expect(carlaActor.page.locator("main")).not.toContainText("Dues collected");
      await expect(carlaActor.page.locator("main")).not.toContainText("Members by status");
    } finally {
      await carlaActor.context.close();
    }
  });

  test("Step 7: the owner of a second org sees none of Batch 2010 Alumni Club's members or payments", async ({ browser }) => {
    const gina = await newActor(browser, `gina.owner.${run}@${DOMAIN}`);
    try {
      await createOrg(gina, secondOrg);
      await gotoAsOfficer(gina, `/o/${secondOrg.slug}/dashboard`);
      expect(await kpiValue(gina.page, "Dues collected this month")).toBe("₱0.00");
      expect(await kpiValue(gina.page, "Dues collected this year")).toBe("₱0.00");
      for (const [, label] of STATUSES) expect(await statusCount(gina.page, label)).toBe(0);
      await expect(gina.page.locator("main")).not.toContainText(carla.name);

      await gina.page.goto(`/o/${org.slug}/dashboard`);
      await expect(gina.page.locator("body")).not.toContainText("Dues collected");
      await expect(gina.page.locator("body")).not.toContainText("₱1,200.00");
      await expect(gina.page.locator("body")).not.toContainText(carla.name);
    } finally {
      await gina.context.close();
    }
  });

  test("Step 8: the platform admin's cross-org view shows counts per org only, with no personal data or edit actions", async () => {
    test.skip(true, "MEM-10-5 (Reports & dashboard: Stretch) is not merged yet: the cross-org view does not exist");
  });
});
