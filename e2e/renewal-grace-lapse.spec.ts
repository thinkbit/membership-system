import { expect, test } from "@playwright/test";

import { formatPlainDate } from "../src/lib/domain/plain-date";
import { rpcAsUser, selectAsUser, signIn } from "./helpers";
import {
  DOMAIN,
  addDays,
  applyToJoin,
  approveApplication,
  confirmPayment,
  createLevel,
  createOrg,
  gotoAsOfficer,
  inviteOfficer,
  manilaToday,
  newActor,
  newVisitor,
  runId,
  runRenewalJob,
  sendProof,
  serviceRest,
  useAnniversaryYear,
  type Actor,
} from "./journey-helpers";

/*
 * JOURNEYS.md, journey 4: "Renewal reminder, grace period and auto-lapse, then reinstatement"
 * (MEM-07, MEM-06, MEM-09, MEM-05, MEM-08, MEM-10). One test per journey step, run in order.
 *
 * Fake dates: Dan's expiry date is seeded 40 days in the past (set-up with the local service role
 * key: the member's expiry and joined dates and his first, waived invoice's period), and the daily
 * job is run through POST /api/jobs/renewals with {"run_on"} for days around that expiry. Every
 * run day is in the past, so members other journeys create today (expiring a year from now) are
 * never touched. Status changes are stamped with the real time, so the renewals board's "lapsed
 * this month" and the dashboard's chart and retention window (the last 12 months) see Dan's lapse
 * and return. The job runs for every org of the local database: local stack only.
 *
 * Set-up (not a journey step): Ana's anniversary-year club with a ₱1,200.00 yearly level and Ben as
 * treasurer; Dan applies, is approved and his first invoice is waived (Active).
 * Fake data only: the JOURNEYS.md cast with a run suffix, a fresh org per run.
 */

const run = runId();
const org = { name: `Batch 2010 Alumni Club ${run}`, slug: `batch-2010-alumni-${run}` };
const dan = { name: `Dan Lim ${run}`, email: `dan.member.${run}@${DOMAIN}`, level: "Regular" };
const REFERENCE = `BT-${run.toUpperCase()}`;
const EXPIRY = addDays(manilaToday(), -40);

type MemberRow = { id: string; status: string; expires_on: string | null };
type OutboxRow = { template: string; payload: { milestone?: number } };

test.describe.configure({ mode: "serial" });

test.describe("@journey 4. Renewal reminder, grace period and auto-lapse, then reinstatement", () => {
  let ana: Actor;
  let ben: Actor;
  let orgId = "";
  let danId = "";
  let memberNo = "";
  let firstInvoiceNo = "";
  let renewalNo = "";

  const member = async () => (await selectAsUser<MemberRow>(ana.context, `members?select=id,status,expires_on&id=eq.${danId}`))[0];
  const renewalInvoices = () =>
    selectAsUser<{ invoice_no: string; status: string; amount_centavos: number }>(
      ana.context,
      `invoices?select=invoice_no,status,amount_centavos&member_id=eq.${danId}&period_start=eq.${addDays(EXPIRY, 1)}`,
    );
  const reminders = () =>
    selectAsUser<OutboxRow>(ana.context, `outbox?select=template,payload&org_id=eq.${orgId}&to_email=eq.${encodeURIComponent(dan.email)}&template=eq.renewal.reminder`);
  const history = () =>
    selectAsUser<{ from_status: string | null; to_status: string; reason: string | null }>(
      ana.context,
      `member_status_history?select=from_status,to_status,reason&member_id=eq.${danId}&order=changed_at.asc`,
    );

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(240_000);
    ana = await newActor(browser, `ana.owner.${run}@${DOMAIN}`);
    ben = await newActor(browser, `ben.treasurer.${run}@${DOMAIN}`);

    await createOrg(ana, org);
    await createLevel(ana, org.slug, { name: "Regular", dues: "1200", period: "Every year", approval: "Officer review" });
    await useAnniversaryYear(ana, org.slug);
    await inviteOfficer(ana, org.slug, ben.email, "Treasurer");
    orgId = (await selectAsUser<{ id: string }>(ana.context, `organizations?select=id&slug=eq.${org.slug}`))[0].id;

    await applyToJoin(browser, org.slug, dan);
    ({ memberNo, invoiceNo: firstInvoiceNo } = await approveApplication(ana, org.slug, dan.name));
    const [row] = await selectAsUser<{ id: string }>(ana.context, `members?select=id&member_no=eq.${memberNo}&org_id=eq.${orgId}`);
    danId = row.id;
    const [first] = await selectAsUser<{ id: string }>(ana.context, `invoices?select=id&invoice_no=eq.${firstInvoiceNo}&org_id=eq.${orgId}`);
    await rpcAsUser(ana.context, "waive_invoice", { invoice: first.id, reason: "E2E: first year sponsored" });

    // Fake dates: Dan's year ended 40 days ago (the first invoice covered that year).
    await serviceRest(`invoices?id=eq.${first.id}`, {
      method: "PATCH",
      body: { period_start: addDays(EXPIRY, -364), period_end: EXPIRY, due_on: addDays(EXPIRY, -350) },
    });
    await serviceRest(`members?id=eq.${danId}`, { method: "PATCH", body: { joined_on: addDays(EXPIRY, -364), expires_on: EXPIRY } });
    expect(await member()).toMatchObject({ status: "active", expires_on: EXPIRY });
  });

  test.afterAll(async () => {
    await ana?.context.close();
    await ben?.context.close();
  });

  test("Step 1: 30 days before expiry the job issues one renewal invoice with the next number and queues one 30-day reminder", async ({ request }) => {
    await runRenewalJob(request, addDays(EXPIRY, -30));
    const invoices = await renewalInvoices();
    expect(invoices).toHaveLength(1);
    renewalNo = invoices[0].invoice_no;
    expect(invoices[0]).toMatchObject({ status: "open", amount_centavos: 120_000 });
    expect(Number(renewalNo.slice(4))).toBe(Number(firstInvoiceNo.slice(4)) + 1);

    const sent = await reminders();
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.milestone).toBe(30);
  });

  test("Step 2: a second run on the same day adds no invoice and no outbox row", async ({ request }) => {
    const outboxBefore = await selectAsUser(ana.context, `outbox?select=id&org_id=eq.${orgId}`);
    await runRenewalJob(request, addDays(EXPIRY, -30));
    expect(await renewalInvoices()).toHaveLength(1);
    expect(await selectAsUser(ana.context, `outbox?select=id&org_id=eq.${orgId}`)).toHaveLength(outboxBefore.length);
  });

  test("Step 3: at 7 days and 0 days before expiry the job queues one 7-day and one 0-day reminder", async ({ request }) => {
    for (let day = -29; day <= 0; day += 1) await runRenewalJob(request, addDays(EXPIRY, day));
    const milestones = (await reminders()).map((row) => row.payload.milestone).sort((a, b) => (b ?? 0) - (a ?? 0));
    expect(milestones).toEqual([30, 7, 0]);
    expect(await renewalInvoices()).toHaveLength(1);
  });

  test("Step 4: the day after expiry, unpaid, Dan is in Grace and his history shows active to grace with a reason", async ({ request }) => {
    await runRenewalJob(request, addDays(EXPIRY, 1));
    expect((await member()).status).toBe("grace");
    const change = (await history()).find((row) => row.from_status === "active" && row.to_status === "grace");
    expect(change?.reason).toContain(`Grace period started: renewal not paid by the expiry date, ${formatPlainDate(EXPIRY)}`);

    await gotoAsOfficer(ana, `/o/${org.slug}/members/${danId}`);
    await expect(ana.page.getByRole("list", { name: "Status changes, newest first" }).getByRole("listitem").first()).toContainText("Grace period started");
  });

  test("Step 5: past the org's 30 grace days Dan is Lapsed, and the public verify page says Lapsed", async ({ request, browser }) => {
    await runRenewalJob(request, addDays(EXPIRY, 30));
    expect((await member()).status).toBe("grace");
    await runRenewalJob(request, addDays(EXPIRY, 31));
    expect((await member()).status).toBe("lapsed");

    const visitor = await newVisitor(browser);
    try {
      await visitor.page.goto(`/o/${org.slug}/verify/${memberNo}`);
      await expect(visitor.page.getByTestId("verify-status")).toHaveText("Lapsed");
      await expect(visitor.page.getByTestId("verify-name")).toHaveText(dan.name);
    } finally {
      await visitor.context.close();
    }
  });

  test("Step 6: on the renewals board Dan is under 'lapsed this month'; Ana sends a reminder and sees 1 reminder queued", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/renewals/board`);
    const lapsed = ana.page.getByRole("region", { name: /^Lapsed this month/ });
    await expect(lapsed.getByRole("listitem", { name: dan.name })).toContainText(memberNo);

    await ana.page.getByRole("button", { name: "Send reminder to 1 member who lapsed this month" }).click();
    const dialog = ana.page.getByRole("alertdialog", { name: "Send renewal reminders?" });
    await dialog.getByRole("button", { name: "Send reminder to 1 member who lapsed this month" }).click();
    await expect(lapsed.getByRole("status")).toContainText(/1 reminder email queued/);
    const queued = await selectAsUser(ana.context, `outbox?select=id&org_id=eq.${orgId}&template=eq.renewal.board_reminder&to_email=eq.${encodeURIComponent(dan.email)}`);
    expect(queued).toHaveLength(1);
  });

  test("Step 7: Dan sends a bank-transfer proof for the renewal invoice and Ben confirms it: Active again with a new expiry; history shows lapsed to active", async ({ browser }) => {
    const danActor = await newActor(browser, dan.email);
    try {
      await signIn(danActor.page, dan.email);
      const item = await sendProof(danActor, renewalNo, { method: "Bank transfer", reference: REFERENCE });
      await expect(item.getByRole("status")).toContainText("Waiting for review");
    } finally {
      await danActor.context.close();
    }

    await signIn(ben.page, ben.email);
    await confirmPayment(ben, org.slug, { reference: REFERENCE, invoiceNo: renewalNo, memberName: dan.name, amount: "₱1,200.00" });

    const reinstated = await member();
    expect(reinstated.status).toBe("active");
    expect(reinstated.expires_on!.slice(0, 10) > EXPIRY).toBe(true);
    const rows = await history();
    expect(rows.at(-1)).toMatchObject({ from_status: "lapsed", to_status: "active" });
  });

  test("Step 8: the dashboard's new versus lapsed chart and retention rate include Dan's lapse and return", async () => {
    await gotoAsOfficer(ana, `/o/${org.slug}/dashboard`);
    await ana.page.getByText("Show the numbers as a table").click();
    const months = ana.page.getByRole("table").filter({ has: ana.page.getByRole("columnheader", { name: /Lapsed/ }) });
    const lastMonth = months.getByRole("row").last();
    await expect(lastMonth.getByRole("cell").last()).toHaveText("1"); // this month: Dan's lapse

    const retention = ana.page.getByRole("region", { name: "Retention rate" });
    await expect(retention).toContainText("100%");
    await expect(retention).toContainText("1 of 1 member due to renew did renew");
  });
});
