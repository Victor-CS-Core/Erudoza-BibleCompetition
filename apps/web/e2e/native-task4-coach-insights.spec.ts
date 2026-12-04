// Task 4 (Combined Plan, Batch B) — Coach Insights verification at 390px.
// Runs on the native Miniflare fixture (scripts/e2e-native.mjs), which serves
// the BUILT app from dist-native. The fixture seeds a coach
// (admin@erudoza.local, Owner) and one student with no season work, so the
// student classifies Not started → Needs help. Checks: the Coach Insights
// surface renders on Admin Home with the Needs-help filter as the default
// view, there is NO horizontal scroll at 390px, and the coach task time
// (sign-in → needs-help identified, same fixture method as Task 0's
// ~4,293 ms Engagement-tab baseline) is recorded. Screenshots land in
// ~/workspace/erudoza-outpolish-plan/batch-b-screenshots/.
import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const planDir = join(process.cwd(), "..", "..", "..", "erudoza-outpolish-plan");
const shotDir = join(planDir, "batch-b-screenshots");
mkdirSync(shotDir, { recursive: true });

test("Coach Insights at 390px: needs-help default, no horizontal scroll, timed", async ({ page }) => {
  const password = process.env.ERUDOZA_E2E_PASSWORD!;
  const started = Date.now();
  await page.goto("/login");
  await page.getByLabel("Email or username").fill("admin@erudoza.local");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(/\/admin$/);
  const insights = page.getByTestId("coach-insights");
  await expect(insights).toBeVisible();
  await expect(insights.getByText("Needs help", { exact: true }).first()).toBeVisible();
  await expect(insights.getByText("Not started yet")).toBeVisible();
  const elapsedMs = Date.now() - started;

  // One-handed phone check: the document must not scroll horizontally.
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);

  // Filters are tappable buttons in the panel.
  await insights.getByRole("button", { name: /All \(\d+\)/ }).click();
  await expect(insights.getByText("Not started yet")).toBeVisible();
  await insights.getByRole("button", { name: /Needs help \(\d+\)/ }).click();

  await page.screenshot({ path: join(shotDir, "coach-insights-390.png"), fullPage: true });
  writeFileSync(join(planDir, "task4-coach-insights-results.json"), JSON.stringify({
    measure: "coach sign-in -> needs-help identified on Coach Insights (Admin Home)",
    elapsedMs,
    baselineMs: 4293,
    baselinePath: "old Engagement-tab path (Task 0)",
    targetMs: 30000,
    horizontalOverflow: overflow,
    singleRun: true,
    fixture: "local loopback Miniflare (relative baseline method, as Task 0/2/3)",
  }, null, 2));
  console.log(`COACH_INSIGHTS_MS=${elapsedMs}`);
});
