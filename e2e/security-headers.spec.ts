import { expect, test } from "@playwright/test";

/*
 * MEM-SEC: every response sends Content-Security-Policy (with frame-ancestors 'none'),
 * Strict-Transport-Security and X-Content-Type-Options, whatever kind of response it is: a page,
 * a redirect from the proxy, a route handler, a 404, a static file or a script bundle. And /login
 * loads and hydrates with no CSP violation. (Unit tests: src/lib/security-headers.test.ts.)
 */

function expectHeaders(headers: Record<string, string>, url: string) {
  expect(headers["content-security-policy"], url).toMatch(/(^|;\s*)frame-ancestors 'none'(;|$)/);
  expect(headers["strict-transport-security"], url).toMatch(/max-age=\d+/);
  expect(headers["x-content-type-options"], url).toBe("nosniff");
}

test("every kind of response sends the security headers", async ({ request }) => {
  const login = await request.get("/login");
  const html = await login.text();
  const script = html.match(/\/_next\/static\/[^"]+\.js/)?.[0];
  expect(script, "a script bundle on /login").toBeTruthy();

  for (const url of ["/login", "/", "/o/sample-alumni/members", "/api/jobs/renewals", "/o/sample-alumni", "/favicon.ico", script!]) {
    const res = await request.get(url, { maxRedirects: 0 });
    expectHeaders(res.headers(), url);
  }
});

test("the sign-in page works under the CSP", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (msg) => {
    if (/Content Security Policy|Refused to/i.test(msg.text())) violations.push(msg.text());
  });
  await page.goto("/login");
  const email = page.getByLabel(/email/i).first();
  await email.fill("someone@example.com");
  await expect(email).toHaveValue("someone@example.com");
  expect(violations).toEqual([]);
});
