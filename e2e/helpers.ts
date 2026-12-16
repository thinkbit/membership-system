import { createHmac } from "node:crypto";

import { loadEnvConfig } from "@next/env";
import { expect, type BrowserContext, type Page } from "@playwright/test";

/** Local Mailpit (supabase/config.jsonc inbucket port). Never a real inbox. */
const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? "http://127.0.0.1:54424";

type MailpitSearch = { messages: { ID: string; Created: string }[] };
type MailpitMessage = { Text: string; HTML: string };

/** Waits for the newest sign-in email to `email` and returns its 6-digit code. */
async function readSignInCode(email: string, after: number): Promise<string> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const search = await fetch(`${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    if (search.ok) {
      const { messages } = (await search.json()) as MailpitSearch;
      const latest = messages.find((message) => Date.parse(message.Created) >= after - 1_000);
      if (latest) {
        const message = (await (await fetch(`${MAILPIT_URL}/api/v1/message/${latest.ID}`)).json()) as MailpitMessage;
        const code = `${message.Text} ${message.HTML}`.match(/\b(\d{6})\b/)?.[1];
        if (code) return code;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`No sign-in code arrived in Mailpit for ${email}`);
}

/** Signs in with an email code through the real /login page. */
export async function signIn(page: Page, email: string) {
  await page.goto("/login");
  const sentAt = Date.now();
  await page.getByLabel("Email address").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in code" }).click();
  await expect(page.getByLabel("6-digit code")).toBeVisible();
  await page.getByLabel("6-digit code").fill(await readSignInCode(email, sentAt));
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/**
 * MEM-03-4 renamed the level form's options to plain words. Specs written before that still pass
 * the old names; they map to the new labels here.
 */
const LEVEL_OPTION_LABELS: Record<string, string> = {
  Yearly: "Every year",
  Monthly: "Every month",
  "Lifetime (one-time)": "Once (lifetime)",
  Automatic: "Applicants join right away",
  "Officer review": "An officer reviews each application",
};

/** Fills and submits the level form (new or edit page). */
export async function fillLevelForm(
  page: Page,
  level: {
    name: string;
    dues: string;
    period: "Yearly" | "Monthly" | "Lifetime (one-time)" | "Every year" | "Every month" | "Once (lifetime)";
    approval?: string;
  },
) {
  await page.getByLabel("Level name").fill(level.name);
  await page.getByLabel("Dues (₱)").fill(level.dues);
  await page.getByRole("radio", { name: LEVEL_OPTION_LABELS[level.period] ?? level.period }).check();
  if (level.approval) {
    await page.getByRole("radio", { name: LEVEL_OPTION_LABELS[level.approval] ?? level.approval }).check();
  }
}

/** RFC 6238 code (SHA-1, 6 digits, 30 s) for a base32 authenticator setup key. Test use only. */
export function totpCode(base32Secret: string, now = Date.now()): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of base32Secret.replace(/[\s=]/g, "").toUpperCase()) {
    const value = alphabet.indexOf(char);
    if (value < 0) throw new Error("The setup key is not base32");
    bits += value.toString(2).padStart(5, "0");
  }
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const hmac = createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  return ((hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

/** Reads the authenticator setup key shown as text next to the QR code (MEM-02-4: #setup-key). */
export async function readSetupKey(page: Page): Promise<string> {
  const text = await page.locator("#setup-key").innerText();
  return text.replace(/^\s*Setup key:\s*/i, "").replace(/\s+/g, "");
}

/**
 * Officers must turn on two-step verification. When the app sends the page to /mfa/setup, sets up
 * an authenticator with the shown setup key and confirms it with a computed code.
 */
export async function completeOfficerMfa(page: Page) {
  // The form action (e.g. "Create organization") redirects after a server round trip: wait for it
  // to finish, or the URL check below runs on the old page and skips the setup.
  await page.waitForLoadState("networkidle");
  if (!new URL(page.url()).pathname.startsWith("/mfa/setup")) return;
  await page.getByRole("button", { name: "Set up authenticator app" }).click();
  const secret = await readSetupKey(page);
  await page.getByLabel("Authenticator code").fill(totpCode(secret));
  await page.getByRole("button", { name: "Turn on two-step verification" }).click();
  await expect(page).not.toHaveURL(/\/mfa\//);
}

/**
 * Reads rows through the local Supabase REST API as the user signed in on `context`, so RLS applies
 * exactly as in the app. Used for data that has no page yet (invoices, outbox). Needs
 * NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (from .env.local) in the environment.
 */
export async function selectAsUser<T>(context: BrowserContext, path: string): Promise<T[]> {
  loadEnvConfig(process.cwd());
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (.env.local)");

  // @supabase/ssr keeps the session in sb-<ref>-auth-token, split into .0, .1, ... when long.
  const cookies = (await context.cookies())
    .filter((cookie) => /^sb-.+-auth-token(\.\d+)?$/.test(cookie.name))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const raw = cookies.map((cookie) => cookie.value).join("");
  const json = raw.startsWith("base64-") ? Buffer.from(raw.slice(7), "base64url").toString("utf8") : decodeURIComponent(raw);
  const accessToken = (JSON.parse(json) as { access_token?: string }).access_token;
  if (!accessToken) throw new Error("No Supabase session in this browser context");

  const response = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/${path}`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}`, "Accept-Profile": "membership" },
  });
  if (!response.ok) throw new Error(`REST ${path} failed with HTTP ${response.status}`);
  return (await response.json()) as T[];
}

/**
 * MEM-08-3: calls a membership RPC through the local Supabase REST API as the user signed in on
 * `context` (RLS and the function's own checks apply exactly as in the app). Used for steps that
 * have no page yet, such as marking a member active after payment (MEM-06).
 */
export async function rpcAsUser<T>(context: BrowserContext, fn: string, args: Record<string, unknown>): Promise<T> {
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

  const response = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken}`,
      "Content-Profile": "membership",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!response.ok) throw new Error(`RPC ${fn} failed with HTTP ${response.status}`);
  const text = await response.text();
  return (text ? JSON.parse(text) : null) as T;
}

/**
 * Switches an org to the anniversary membership year in Settings (owner, MFA done). MEM-03-5:
 * calendar-year orgs (the default) pro-rate a yearly level's first invoice, so flows that expect
 * the full dues on the first invoice use an anniversary-year org.
 */
export async function setAnniversaryYear(page: Page, slug: string) {
  await page.goto(`/o/${slug}/settings`);
  const form = page.locator("form", { has: page.getByRole("radio", { name: /^Anniversary/ }) });
  await form.getByRole("radio", { name: /^Anniversary/ }).check();
  await form.getByRole("button", { name: "Save changes" }).click();
  await expect(page).toHaveURL(/saved=year/);
}
