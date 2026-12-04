import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
// Banner-spacing fix verification (KRONO-10): dedicated config modelled on
// playwright.task3.config.ts. Runs the self-contained Miniflare fixture
// (scripts/e2e-native.mjs), which serves the BUILT app from dist-native.
process.env.ERUDOZA_E2E_PASSWORD ??= `E2e!${randomUUID()}`;
const runId = (process.env.ERUDOZA_BANNER_FIX_RUN_ID ??= randomUUID());
process.env.ERUDOZA_NATIVE_RUN_ID ??= runId;
process.env.ERUDOZA_NATIVE_PID_FILE = `test-results/banner-fix-server-${runId}.pid`;
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["native-banner-fix.spec.ts"],
  outputDir: `./test-results/banner-fix-${runId}`,
  globalTeardown: "./scripts/e2e-native-teardown.mjs",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 300_000,
  use: {
    baseURL: "http://localhost:8789",
    extraHTTPHeaders: { Origin: "http://localhost:8789" },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node scripts/e2e-native.mjs",
    url: "http://127.0.0.1:8790/ready",
    reuseExistingServer: false,
    timeout: 180_000,
    env: { ...process.env },
  },
  projects: [
    { name: "mobile-390", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
  ],
});
