import { loadEnvConfig } from "@next/env";
import { expect, type APIRequestContext, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";

import { fillLevelForm, readSetupKey, signIn, totpCode } from "./helpers";

/*
 * Shared steps for the JOURNEYS.md specs (MEM-E2E). Every journey runs against the local stack
 * loaded with supabase/seed.sql and creates its own fresh org and @example.com people per run, so
 * the journeys never depend on each other or on the order they run in.
 * Fake data only (RA 10173): the cast from JOURNEYS.md with a run suffix in every email.
 */

/** Email domain the local stack lets sign in (README "Local setup": ALLOWED_EMAIL_DOMAIN). */
export const DOMAIN = (process.env.ALLOWED_EMAIL_DOMAIN ?? "example.com").split(",")[0].trim();

/** A short id that makes emails, slugs and references unique per run. */
export function runId(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 36 ** 2)
    .toString(36)
    .padStart(2, "0")}`;
}

/** A 1 x 1 PNG: a real image by its bytes, as the server checks (logos, photos, payment proofs). */
export const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

export const PHONE = { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } satisfies BrowserContextOptions;

/** A person in a journey: their own browser context, page and (for officers) authenticator key. */
export type Actor = { email: string; context: BrowserContext; page: Page; mfaSecret?: string };

export async function newActor(browser: Browser, email: string, options: BrowserContextOptions = {}): Promise<Actor> {
  const context = await browser.newContext({ acceptDownloads: true, ...options });
  return { email, context, page: await context.newPage() };
}

/** A signed-out visitor. `ip` is sent as the client IP so verify-page rate limits stay per test. */
export async function newVisitor(browser: Browser, options: BrowserContextOptions & { ip?: string } = {}) {
  const { ip, ...rest } = options;
  const context = await browser.newContext({
    ...rest,
    extraHTTPHeaders: { "x-nf-client-connection-ip": ip ?? fakeIp() },
  });
  return { context, page: await context.newPage() };
}

/** A random address from TEST-NET-3 (203.0.113.0/24, RFC 5737), never a real visitor. */
export function fakeIp(): string {
  return `203.0.113.${1 + Math.floor(Math.random() * 254)}`;
}

// ---------------------------------------------------------------------------------------------
// Two-step verification for officers
// ---------------------------------------------------------------------------------------------

const lastStepUsed = new Map<string, number>();

/** A fresh TOTP code; waits for the next 30 s step if this key already used the current one. */
async function freshCode(secret: string): Promise<string> {
  const step = () => Math.floor(Date.now() / 30_000);
  while (lastStepUsed.get(secret) === step()) await new Promise((resolve) => setTimeout(resolve, 1_000));
  lastStepUsed.set(secret, step());
  return totpCode(secret);
}

/** On /mfa/setup: sets up an authenticator app and returns its key (kept on the actor). */
export async function setUpMfa(actor: Actor): Promise<string> {
  const { page } = actor;
  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  const secret = await readSetupKey(page);
  await page.getByLabel("Authenticator code").fill(await freshCode(secret));
  await page.getByRole("button", { name: "Turn on two-step verification" }).click();
  await expect(page).not.toHaveURL(/\/mfa\//);
  actor.mfaSecret = secret;
  return secret;
}

/** On /mfa/verify: enters a code from the actor's authenticator key. */
export async function passMfa(actor: Actor) {
  if (!actor.mfaSecret) throw new Error(`${actor.email} has no authenticator set up`);
  await actor.page.getByLabel("Authenticator code").fill(await freshCode(actor.mfaSecret));
  await actor.page.getByRole("button", { name: /verify|continue|sign in/i }).click();
  await expect(actor.page).not.toHaveURL(/\/mfa\//);
}

/** Completes whichever 2FA step the app sent the page to, if any. */
export async function handleMfa(actor: Actor) {
  await actor.page.waitForLoadState("networkidle");
  const path = new URL(actor.page.url()).pathname;
  if (path.startsWith("/mfa/setup")) await setUpMfa(actor);
  else if (path.startsWith("/mfa/verify")) await passMfa(actor);
}

/** Opens an officer page, passing 2FA first when the app asks for it. */
export async function gotoAsOfficer(actor: Actor, path: string) {
  await actor.page.goto(path);
  if (new URL(actor.page.url()).pathname.startsWith("/mfa/")) {
    await handleMfa(actor);
    await actor.page.goto(path);
  }
  expect(new URL(actor.page.url()).pathname).toBe(path.split("?")[0]);
}

// ---------------------------------------------------------------------------------------------
// Org, levels, officers
// ---------------------------------------------------------------------------------------------

/** Signs in and creates an org through /o/new (the creator becomes its owner and sets up 2FA). */
export async function createOrg(owner: Actor, org: { name: string; slug: string }) {
  await signIn(owner.page, owner.email);
  await owner.page.goto("/o/new");
  await owner.page.getByLabel("Organization name").fill(org.name);
  await owner.page.getByLabel("Web address").fill(org.slug);
  await owner.page.getByRole("button", { name: "Create organization" }).click();
  await expect(owner.page).toHaveURL(new RegExp(`/(mfa/setup|o/${org.slug})`));
  await handleMfa(owner);
  await expect(owner.page).toHaveURL(new RegExp(`/o/${org.slug}`));
}

export type LevelInput = Parameters<typeof fillLevelForm>[1] & { description?: string };

export async function createLevel(owner: Actor, slug: string, level: LevelInput) {
  await gotoAsOfficer(owner, `/o/${slug}/levels/new`);
  await fillLevelForm(owner.page, level);
  if (level.description) await owner.page.getByLabel("Description (optional)").fill(level.description);
  await owner.page.getByRole("button", { name: "Create level" }).click();
  await expect(owner.page.getByText("Level created.")).toBeVisible();
}

/** Settings: switches the org to the anniversary year so first invoices carry the full yearly dues. */
export async function useAnniversaryYear(owner: Actor, slug: string) {
  await gotoAsOfficer(owner, `/o/${slug}/settings`);
  const form = owner.page.locator("form", { has: owner.page.getByRole("radio", { name: /^Anniversary/ }) });
  await form.getByRole("radio", { name: /^Anniversary/ }).check();
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(owner.page).toHaveURL(/saved=year/);
}

export async function inviteOfficer(owner: Actor, slug: string, email: string, role: "Treasurer" | "Admin") {
  await gotoAsOfficer(owner, `/o/${slug}/settings`);
  await owner.page.getByLabel("Email address").fill(email);
  await owner.page.getByRole("radio", { name: new RegExp(`^${role}`) }).check();
  await owner.page.getByRole("button", { name: "Send invitation" }).click();
  await expect(owner.page.getByRole("status").filter({ hasText: `Invitation queued for ${email}` })).toBeVisible();
}

// ---------------------------------------------------------------------------------------------
// Join, approve, pay
// ---------------------------------------------------------------------------------------------

export type Applicant = { name: string; email: string; level: string };

/** A signed-out visitor submits the public join form. */
export async function applyToJoin(browser: Browser, slug: string, applicant: Applicant, options: BrowserContextOptions = {}) {
  const visitor = await newVisitor(browser, options);
  const join = visitor.page;
  await join.goto(`/o/${slug}/join`);
  await join.getByRole("radio", { name: new RegExp(applicant.level) }).check();
  await join.getByLabel("Full name", { exact: true }).fill(applicant.name);
  await join.getByLabel("Email address", { exact: true }).fill(applicant.email);
  await join.getByRole("checkbox", { name: /privacy notice/ }).check();
  await join.getByRole("button", { name: "Submit application" }).click();
  await expect(join.getByRole("heading", { name: "Application sent" })).toBeVisible();
  await visitor.context.close();
}

/** Approves an application from the review queue; returns the member and first invoice numbers. */
export async function approveApplication(owner: Actor, slug: string, name: string, note?: string) {
  await gotoAsOfficer(owner, `/o/${slug}/applications`);
  if (note) {
    const card = owner.page.getByRole("listitem").filter({ has: owner.page.getByRole("button", { name: `Approve ${name}` }) });
    await card.getByLabel(/note/i).fill(note);
  }
  await owner.page.getByRole("button", { name: `Approve ${name}` }).click();
  await owner.page
    .getByRole("alertdialog", { name: `Approve ${name}?` })
    .getByRole("button", { name: "Approve", exact: true })
    .click();
  const banner = owner.page.getByRole("status").filter({ hasText: `${name} approved as member` });
  await expect(banner).toBeVisible();
  const text = await banner.innerText();
  const memberNo = text.match(/member ([A-Z0-9]+-\d{5})/)?.[1];
  const invoiceNo = text.match(/Invoice (INV-\d{5})/)?.[1];
  if (!memberNo || !invoiceNo) throw new Error(`No member or invoice number in "${text}"`);
  return { memberNo, invoiceNo };
}

/** Member, on /invoices: sends a proof for one invoice. */
export async function sendProof(
  member: Actor,
  invoiceNo: string,
  proof: { method: "GCash" | "Bank transfer"; reference: string; file?: { name: string; mimeType: string; buffer: Buffer } },
) {
  const page = member.page;
  if (new URL(page.url()).pathname !== "/invoices") await page.goto("/invoices");
  const item = page.getByRole("listitem", { name: `Invoice ${invoiceNo}` });
  await item.getByRole("radio", { name: proof.method }).check();
  await item.getByLabel("Reference number").fill(proof.reference);
  await item
    .getByLabel("Choose screenshot or file")
    .setInputFiles(proof.file ?? { name: "proof.png", mimeType: "image/png", buffer: PNG_1PX });
  await item.getByRole("button", { name: `Send proof for ${invoiceNo}` }).click();
  return item;
}

/** Officer, on the payments queue: confirms one proof; returns the receipt number. */
export async function confirmPayment(
  officer: Actor,
  slug: string,
  payment: { reference: string; invoiceNo: string; memberName: string; amount: string },
) {
  await gotoAsOfficer(officer, `/o/${slug}/payments`);
  const queueItem = officer.page.getByRole("listitem").filter({ hasText: payment.reference });
  await queueItem.getByRole("button", { name: `Confirm payment for ${payment.invoiceNo} from ${payment.memberName}` }).click();
  await officer.page
    .getByRole("alertdialog", { name: `Confirm ${payment.amount} from ${payment.memberName} for ${payment.invoiceNo}?` })
    .getByRole("button", { name: `Confirm payment for ${payment.invoiceNo}` })
    .click();
  const notice = officer.page.getByRole("status").filter({ hasText: `Payment for ${payment.invoiceNo} confirmed` });
  await expect(notice).toBeVisible();
  const receiptNo = (await notice.innerText()).match(/OR-\d{5}/)?.[0];
  if (!receiptNo) throw new Error("No receipt number in the confirmation notice");
  return receiptNo;
}

// ---------------------------------------------------------------------------------------------
// Dates, money, dashboard
// ---------------------------------------------------------------------------------------------

/** Today's date in Asia/Manila, YYYY-MM-DD. */
export function manilaToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(now);
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** "₱1,234.50" -> 123450 centavos. */
export function centavos(text: string): number {
  const match = text.trim().match(/^₱([\d,]+)\.(\d{2})$/);
  if (!match) throw new Error(`Not a peso amount: ${text}`);
  return Number(match[1].replace(/,/g, "")) * 100 + Number(match[2]);
}

/** The value shown on a dashboard KPI card, e.g. "₱500.00". */
export async function kpiValue(page: Page, label: string): Promise<string> {
  const card = page.locator('[data-slot="card"]').filter({ hasText: label });
  return (await card.locator('[data-slot="card-title"]').innerText()).trim();
}

// ---------------------------------------------------------------------------------------------
// Renewal job (local stack only)
// ---------------------------------------------------------------------------------------------

function jobSecret(): string {
  loadEnvConfig(process.cwd());
  const secret = process.env.RENEWALS_JOB_SECRET ?? "";
  if (secret.length < 32) throw new Error("Set RENEWALS_JOB_SECRET (32+ characters) in .env.local, as in .env.example");
  return secret;
}

/**
 * Runs the daily renewal job for a fake Manila day through POST /api/jobs/renewals, as a scheduler
 * would. Outside production builds the route accepts {"run_on"}. It runs for every org of the
 * local database, so the journeys only ever use past days: members created today are not touched.
 */
export async function runRenewalJob(request: APIRequestContext, runOn: string) {
  const response = await request.post("/api/jobs/renewals", {
    headers: { authorization: `Bearer ${jobSecret()}` },
    data: { run_on: runOn },
  });
  expect(response.status(), `renewal job for ${runOn}`).toBe(200);
  const totals = (await response.json()) as { ok: true; run_on: string; failures: number };
  expect(totals).toMatchObject({ ok: true, run_on: runOn });
  return totals;
}

/** The count under one status in the dashboard's "Members by status" (e.g. "Active"). */
export async function statusCount(page: Page, label: string): Promise<number> {
  const tile = page.locator("dl > div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) });
  return Number((await tile.locator("dd").innerText()).replace(/[^\d]/g, ""));
}

/** Reads a downloaded file (Playwright download) as latin1 text, for PDF checks. */
export async function downloadText(download: { path(): Promise<string | null> }): Promise<string> {
  const { readFile } = await import("node:fs/promises");
  return (await readFile((await download.path())!)).toString("latin1");
}

/**
 * Test set-up only: writes rows with the LOCAL service role key (SUPABASE_SERVICE_ROLE_KEY in
 * .env.local, the key the renewal job route uses), e.g. to seed an expiry date in the past.
 * Refuses anything but a local Supabase URL. Never point this at a shared project.
 */
export async function serviceRest<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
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
