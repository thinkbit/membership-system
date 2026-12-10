import { expect, type Page } from "@playwright/test";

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

/** Fills and submits the level form (new or edit page). */
export async function fillLevelForm(
  page: Page,
  level: { name: string; dues: string; period: "Yearly" | "Monthly" | "Lifetime (one-time)"; approval?: string },
) {
  await page.getByLabel("Level name").fill(level.name);
  await page.getByLabel("Dues (₱)").fill(level.dues);
  await page.getByRole("radio", { name: level.period }).check();
  if (level.approval) await page.getByRole("radio", { name: level.approval }).check();
}
