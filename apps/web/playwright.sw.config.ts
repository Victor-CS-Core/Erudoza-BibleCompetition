import { defineConfig, devices } from "@playwright/test";
import { randomUUID } from "node:crypto";
// Service-worker spec: runs against the self-contained Miniflare fixture
// (scripts/e2e-native.mjs), which serves the BUILT app from dist-native —
// so /sw.js exists at the root exactly as in production (public/ is copied
// verbatim by the Vite build). Build first: npm run build:native.
process.env.ERUDOZA_E2E_PASSWORD ??= `E2e!${randomUUID()}`;
const runId = (process.env.ERUDOZA_SW_RUN_ID ??= randomUUID());
process.env.ERUDOZA_NATIVE_RUN_ID ??= runId;
process.env.ERUDOZA_NATIVE_PID_FILE = `test-results/sw-server-${runId}.pid`;
export default defineConfig({
  testDir: "./e2e",
  testMatch: ["native-service-worker.spec.ts"],
  outputDir: `./test-results/sw-${runId}`,
  globalTeardown: "./scripts/e2e-native-teardown.mjs",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: "list",
  // The update tests restart the fixture server twice each (release flip);
  // give them room on a loaded host.
  timeout: 240_000,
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
    { name: "sw-chromium", use: { ...devices["Desktop Chrome"] } },
  ],
});
