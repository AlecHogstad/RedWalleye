import { defineConfig, devices } from "@playwright/test";

// Browser tests run against a real production build served locally, with the
// backend faked at the network layer (e2e/support/mockSupabase.ts). The build
// is pointed at a host that does not exist, and the tests also block every
// real Supabase host, so no test can reach a live database.
const PORT = 5197;
const env = { VITE_SUPABASE_URL: "https://fake.supabase.co", VITE_SUPABASE_ANON_KEY: "anon" };

export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e/.results",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  timeout: 45_000,
  use: {
    baseURL: `http://localhost:${PORT}/RedWalleye/`,
    ...devices["iPhone 13"],
    defaultBrowserType: "chromium",
    browserName: "chromium",
    trace: "off",
  },
  projects: [
    { name: "journeys", testIgnore: /baseline\.spec\.ts/ },
    // Measurements, not pass/fail checks: run on request with `npm run perf:baseline`.
    { name: "baseline", testMatch: /baseline\.spec\.ts/, fullyParallel: false, workers: 1, timeout: 240_000 },
  ],
  webServer: {
    command: `npx vite build --outDir dist-e2e && npx vite preview --outDir dist-e2e --base /RedWalleye/ --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/RedWalleye/`,
    env,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
