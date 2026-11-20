import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const baseURL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./e2e/.results",
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL, locale: "pl-PL", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], locale: "pl-PL" } }],
  webServer: {
    // Fresh embedded database on every run; serves the built SPA like the Docker image does.
    command: "rm -rf e2e/.data && node apps/api/src/server.ts",
    url: `${baseURL}/healthz`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: "production",
      PORT: String(PORT),
      APP_URL: baseURL,
      AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-e2e-secret",
      DATA_DIR: "e2e/.data",
      WEB_DIST: "apps/web/dist",
      LOG_LEVEL: "warn",
      // CI runs the suite against a real PostgreSQL service; locally PGlite is used.
      ...(process.env.E2E_DATABASE_URL ? { DATABASE_URL: process.env.E2E_DATABASE_URL } : {}),
    },
  },
});
