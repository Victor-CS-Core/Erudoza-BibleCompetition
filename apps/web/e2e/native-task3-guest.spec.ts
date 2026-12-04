// Task 3 (Combined Plan, Batch B) — guest sample-entry verification.
// Runs on the native Miniflare fixture (scripts/e2e-native.mjs), which
// serves the BUILT app from dist-native. Step 5 re-measurement for Success
// Measure #3: the clock starts at the sign-in surface (/login, rendered);
// the path is: click the ONE "Try as a guest" entry -> guest route ->
// first sample question rendered. Single run, same single-run caveat as
// the Task 0 / Task 2 timings. Screenshots land in
// ~/workspace/erudoza-outpolish-plan/batch-b-screenshots/.
import { expect, test } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const planDir = join(process.cwd(), "..", "..", "..", "erudoza-outpolish-plan");
const shotDir = join(planDir, "batch-b-screenshots");
mkdirSync(shotDir, { recursive: true });

test("guest entry -> first sample question, timed (Measure #3)", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByTestId("login-submit")).toBeVisible();
  await expect(page.getByTestId("guest-entry")).toHaveCount(1);
  await page.screenshot({ path: join(shotDir, "guest-entry-390.png"), fullPage: true });

  const started = Date.now();
  await page.getByTestId("guest-entry").click();
  await expect(page).toHaveURL(/\/guest$/);
  const question = page.getByTestId("guest-question");
  await expect(question).toBeVisible();
  const elapsedMs = Date.now() - started;

  await expect(page.getByTestId("guest-notice")).toContainText(/progress isn't saved/i);
  await expect(page.getByTestId("guest-code")).toBeVisible();
  await expect(question).not.toHaveText("");
  await page.screenshot({ path: join(shotDir, "guest-first-question-390.png"), fullPage: true });

  writeFileSync(join(planDir, "task3-guest-results.json"), JSON.stringify({
    measure: "guest sample-entry (sign-in surface -> first sample question)",
    elapsedMs,
    targetPbeCoachMs: 20_000,
    targetAbsoluteMs: 60_000,
    firstQuestion: (await question.textContent())?.trim(),
    singleRun: true,
    fixture: "local loopback Miniflare (relative baseline method, as Task 0/2)",
  }, null, 2));
  console.log(`GUEST_ENTRY_MS=${elapsedMs}`);
});
