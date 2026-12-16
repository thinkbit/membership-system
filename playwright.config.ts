import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests (npm run test:e2e). They need the local stack: `npm run db:start` and a
 * `.env.local` pointing at it (README "Local setup"). Sign-in codes are read from the local
 * Mailpit. Never point these tests at a shared or production Supabase project.
 */
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3001";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: "list",
  timeout: 90_000,
  use: {
    baseURL,
    trace: "off",
    launchOptions: process.env.E2E_CHROMIUM_PATH ? { executablePath: process.env.E2E_CHROMIUM_PATH } : {},
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npm run dev",
    url: `${baseURL}/login`,
    reuseExistingServer: true,
    timeout: 180_000,
  },
});
