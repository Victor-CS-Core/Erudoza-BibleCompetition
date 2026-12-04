import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
// Task 0 baseline measurement (Combined Plan): dedicated config modelled on
// playwright.sw.config.ts / playwright.visual.config.ts. Runs the
// self-contained Miniflare fixture (scripts/e2e-native.mjs), which serves the
// BUILT app from dist-native. The fixture password is generated per run and
// shared with the server through the webServer env, exactly as the existing
// configs do (ERUDOZA_E2E_PASSWORD is set once here and inherited by both).
process.env.ERUDOZA_E2E_PASSWORD ??= `E2e!${randomUUID()}`;
const runId = (process.env.ERUDOZA_BASELINE_RUN_ID ??= randomUUID());
process.env.ERUDOZA_NATIVE_RUN_ID ??= runId;
process.env.ERUDOZA_NATIVE_PID_FILE = `test-results/baseline-server-${runId}.pid`;
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["native-baseline-counts.spec.ts"],
  outputDir: `./test-results/baseline-${runId}`,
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
    { name: "desktop-1440", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    { name: "mobile-390", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } } },
  ],
});
