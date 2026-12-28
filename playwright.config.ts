import { defineConfig, devices } from "@playwright/test";
import { assertLocalMongoUri } from "./tests/support/localMongo";
import { E2E_PORT } from "./tests/e2e/globalSetup";

assertLocalMongoUri(process.env.MONGODB_URI);

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/globalSetup.ts",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  // No retries: a test that only passes sometimes points at a real problem.
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${E2E_PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1400, height: 900 } },
    },
  ],
});
