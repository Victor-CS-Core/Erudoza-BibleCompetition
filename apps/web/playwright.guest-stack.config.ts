import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
// KRONO-12 (guest demo rework) in-card stack-gap verification: dedicated
// config modelled on playwright.task3b.config.ts. Runs the self-contained
// Miniflare fixture (scripts/e2e-native.mjs), which serves the BUILT app
// from dist-native. Fenced: only the guest-stack spec matches here.
process.env.ERUDOZA_E2E_PASSWORD ??= `E2e!${randomUUID()}`;
const runId = (process.env.ERUDOZA_GUESTSTACK_RUN_ID ??= randomUUID());
process.env.ERUDOZA_NATIVE_RUN_ID ??= runId;
process.env.ERUDOZA_NATIVE_PID_FILE = `test-results/gueststack-server-${runId}.pid`;
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["native-guest-stack-gaps.spec.ts"],
  outputDir: `./test-results/gueststack-${runId}`,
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
