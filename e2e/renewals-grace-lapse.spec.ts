import { loadEnvConfig } from "@next/env";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";

import { formatPlainDate } from "../src/lib/domain/plain-date";
import { completeOfficerMfa, fillLevelForm, rpcAsUser, selectAsUser, setAnniversaryYear, signIn } from "./helpers";

/*
 * MEM-07 main flow (MEM-07-3): with fake run dates, the daily renewal job moves a member to grace
 * the day after expiry, to lapsed after the org's 30 grace days, and a confirmed renewal payment
 * makes them active again.
 *
 * The job is called the way a scheduler calls it: POST /api/jobs/renewals with the server-side
 * secret (RENEWALS_JOB_SECRET from .env.local; the route also needs SUPABASE_SERVICE_ROLE_KEY).
 * Outside production builds the route accepts {"run_on": "YYYY-MM-DD"}, so the test runs the job
 * on days around the member's expiry date instead of waiting a year. The job runs for EVERY org of
 * the local database on those days, so run this only against your local stack (README "Local
 * setup"), never a shared or production project.
 *
 * Setup: an owner creates an anniversary-year org with a yearly level, a visitor applies, the owner
 * approves and waives the first invoice (through waive_invoice() over the REST API as the owner,
 * RLS applying), so the member is active with an expiry date a year away. Then: 30 days before
 * expiry the job issues the renewal invoice, the day after expiry the member is in grace, 31 days
 * after it they are lapsed, and the member pays the renewal invoice with a GCash proof that the
 * owner confirms. Fake data only: fresh @example.com users, org and member per run.
 */

/** A 1 x 1 PNG: a real image by its bytes, as the server checks. */
const PNG_PROOF = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

function jobSecret(): string {
  loadEnvConfig(process.cwd());
  const secret = process.env.RENEWALS_JOB_SECRET ?? "";
  if (secret.length < 32) throw new Error("Set RENEWALS_JOB_SECRET (32+ characters) in .env.local, as in .env.example");
  return secret;
}

function addDays(date: string, days: number): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

type JobTotals = { ok: true; run_on: string; failures: number; failed_organizations: number };

/** Runs the daily job for a fake Manila day through the job route, as a scheduler would. */
async function runJob(request: APIRequestContext, runOn: string): Promise<JobTotals> {
  const response = await request.post("/api/jobs/renewals", {
    headers: { authorization: `Bearer ${jobSecret()}` },
    data: { run_on: runOn },
  });
  expect(response.status(), `job for ${runOn}`).toBe(200);
  const totals = (await response.json()) as JobTotals;
  expect(totals).toMatchObject({ ok: true, run_on: runOn });
  return totals;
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

async function newPage(browser: Browser) {
  const context = await browser.newContext();
  return { context, page: await context.newPage() };
}

type MemberRow = { id: string; status: string; expires_on: string | null };

test("with fake dates a member moves to grace, then lapsed, then active again after a confirmed payment", async ({
  page,
  browser,
  request,
}) => {
  const run = Date.now().toString(36);
  const slug = `e2e-renew-${run}`;
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();
  const member = { name: `Rena Prueba ${run}`, email: `e2e.renew.member.${run}@${domain}` };
  const reference = `GC${run.toUpperCase()}07`;

  // The job route refuses calls without the secret, with no details.
  const anonymous = await request.post("/api/jobs/renewals", { data: { run_on: "2030-01-01" } });
  expect(anonymous.status()).toBe(401);
  expect(await anonymous.json()).toEqual({ error: "unauthorized" });
  const wrong = await request.post("/api/jobs/renewals", { headers: { authorization: "Bearer not-the-secret" } });
  expect(wrong.status()).toBe(401);
  expect(await wrong.json()).toEqual({ error: "unauthorized" });

  // Owner: a new anniversary-year org (30 grace days, the default) with a yearly ₱500 level.
  await signIn(page, `e2e.renew.owner.${run}@${domain}`);
  await page.goto("/o/new");
  await page.getByLabel("Organization name").fill(`E2E Renewals Club ${run}`);
  await page.getByLabel("Web address").fill(slug);
  await page.getByRole("button", { name: /create/i }).click();
  await expect(page).toHaveURL(new RegExp(`/(mfa/setup|o/${slug})`));
  await gotoAsOfficer(page, `/o/${slug}/levels/new`);
  await fillLevelForm(page, { name: "Regular", dues: "500", period: "Yearly", approval: "Officer review" });
  await page.getByRole("button", { name: "Create level" }).click();
  await expect(page.getByText("Level created.")).toBeVisible();
  await setAnniversaryYear(page, slug);

  // A visitor applies; the owner approves and waives the first invoice: active for a year.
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

  const owner = page.context();
  const memberQuery = `members?select=id,status,expires_on&email=eq.${encodeURIComponent(member.email)}`;
  const [approved] = await selectAsUser<MemberRow>(owner, memberQuery);
  const [firstInvoice] = await selectAsUser<{ id: string }>(owner, `invoices?select=id&member_id=eq.${approved.id}&status=eq.open`);
  await rpcAsUser(owner, "waive_invoice", { invoice: firstInvoice.id, reason: "E2E: first year sponsored" });
  const [active] = await selectAsUser<MemberRow>(owner, memberQuery);
  expect(active.status).toBe("active");
  const expiresOn = active.expires_on!.slice(0, 10);

  // 30 days before expiry: the job issues the renewal invoice (period starts the day after expiry).
  await runJob(request, addDays(expiresOn, -30));
  const renewals = await selectAsUser<{ invoice_no: string; status: string; amount_centavos: number }>(
    owner,
    `invoices?select=invoice_no,status,amount_centavos&member_id=eq.${approved.id}&period_start=eq.${addDays(expiresOn, 1)}`,
  );
  expect(renewals).toHaveLength(1);
  expect(renewals[0]).toMatchObject({ status: "open", amount_centavos: 50000 });
  const renewalNo = renewals[0].invoice_no;

  // The day after expiry, unpaid: grace. Running the same day again changes nothing.
  await runJob(request, addDays(expiresOn, 1));
  await runJob(request, addDays(expiresOn, 1));
  expect((await selectAsUser<MemberRow>(owner, memberQuery))[0].status).toBe("grace");

  await gotoAsOfficer(page, `/o/${slug}/renewals`);
  const graceSection = page.getByRole("region", { name: /In grace period/ });
  const graceItem = graceSection.getByRole("listitem", { name: member.name });
  await expect(graceItem).toBeVisible();
  await expect(graceItem).toContainText(renewalNo);

  // The last grace day (expiry + 30) still grace; the day after: lapsed.
  await runJob(request, addDays(expiresOn, 30));
  expect((await selectAsUser<MemberRow>(owner, memberQuery))[0].status).toBe("grace");
  await runJob(request, addDays(expiresOn, 31));
  expect((await selectAsUser<MemberRow>(owner, memberQuery))[0].status).toBe("lapsed");

  await page.reload();
  const changes = page.getByRole("region", { name: "Recent grace, lapse and reinstatement" });
  // MEM-07-4: plain reasons, dates written as "31 Dec 2026".
  await expect(changes).toContainText(`Grace period started: renewal not paid by the expiry date, ${formatPlainDate(expiresOn)}`);
  await expect(changes).toContainText(
    `Grace period ended: renewal not paid within 30 days after the expiry date, ${formatPlainDate(expiresOn)}`,
  );
  await expect(page.getByRole("region", { name: /In grace period/ }).getByRole("listitem", { name: member.name })).toHaveCount(0);

  // The member signs in (linking the membership) and sends a GCash proof for the renewal invoice.
  const memberSide = await newPage(browser);
  const memberPage = memberSide.page;
  await signIn(memberPage, member.email);
  await memberPage.goto("/invoices");
  const invoiceItem = memberPage.getByRole("listitem", { name: `Invoice ${renewalNo}` });
  await expect(invoiceItem).toContainText("₱500.00");
  await invoiceItem.getByRole("radio", { name: "GCash" }).check();
  await invoiceItem.getByLabel("Reference number").fill(reference);
  await invoiceItem.getByLabel("Choose screenshot or file").setInputFiles({ name: "gcash.png", mimeType: "image/png", buffer: PNG_PROOF });
  await invoiceItem.getByRole("button", { name: `Send proof for ${renewalNo}` }).click();
  await expect(invoiceItem.getByRole("status").filter({ hasText: "Waiting for review" })).toBeVisible();

  // Still lapsed until an officer confirms the payment.
  expect((await selectAsUser<MemberRow>(memberSide.context, memberQuery))[0].status).toBe("lapsed");

  // The owner confirms it in the payments queue.
  await gotoAsOfficer(page, `/o/${slug}/payments`);
  const queueItem = page.getByRole("listitem").filter({ hasText: reference });
  await queueItem.getByRole("button", { name: `Confirm payment for ${renewalNo} from ${member.name}` }).click();
  await page
    .getByRole("alertdialog", { name: `Confirm ₱500.00 from ${member.name} for ${renewalNo}?` })
    .getByRole("button", { name: `Confirm payment for ${renewalNo}` })
    .click();
  await expect(page.getByRole("status").filter({ hasText: `Payment for ${renewalNo} confirmed` })).toBeVisible();

  // Active again, with a new expiry date after the old one (read as the member, RLS applying).
  const [reinstated] = await selectAsUser<MemberRow>(memberSide.context, memberQuery);
  expect(reinstated.status).toBe("active");
  expect(reinstated.expires_on!.slice(0, 10) > expiresOn).toBe(true);

  await gotoAsOfficer(page, `/o/${slug}/renewals`);
  await expect(page.getByRole("region", { name: "Recent grace, lapse and reinstatement" })).toContainText(
    `Payment confirmed for invoice ${renewalNo}`,
  );
  await expect(page.getByRole("region", { name: "Recent grace, lapse and reinstatement" })).toContainText("(reinstated after lapse)");

  // A run on the next day leaves them active (the new expiry is a year later).
  await runJob(request, addDays(expiresOn, 32));
  expect((await selectAsUser<MemberRow>(memberSide.context, memberQuery))[0].status).toBe("active");

  await memberSide.context.close();
});
