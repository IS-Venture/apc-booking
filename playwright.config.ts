import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end flows against a running app in demo mode (no Stripe key, ALLOW_DEV_LOGIN=1),
 * using the dev database. Start it yourself (`pnpm dev`) or let Playwright start it.
 * Set PW_CHROMIUM to use an already-installed Chromium instead of `npx playwright install chromium`.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    locale: "es-MX",
    timezoneId: "America/Mexico_City",
    ...devices["Desktop Chrome"],
    launchOptions: process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
  },
  webServer: process.env.E2E_BASE_URL ? undefined : {
    command: "pnpm dev",
    url: "http://localhost:3000/novias",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
