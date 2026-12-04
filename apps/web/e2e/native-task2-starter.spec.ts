// Task 2 starter state (Batch B) — run ALONE on a fresh fixture: the student must have no season/assignment yet, so no other spec may create one first.
//
// Runs on the same native Miniflare fixture and with the same counting and
// timing methods as the Task 0 baseline spec (native-baseline-counts.spec.ts):
//  - Primary CTAs above the fold = visible elements carrying .ds-button-primary
//    OR contained in the ActionDock (.mobile-action-dock), de-duplicated,
//    intersecting the initial 390px viewport before any scroll.
//  - Step 7 re-measurement: season created via the coach API first (synthetic
//    Daniel 1:1-3 assignment, Standard difficulty, activated); the clock
//    starts at the login page; path = sign-in -> HQ -> start deck -> first
//    card answered -> attempt accepted + feedback rendered. Single run.
// Screenshots + results land in ~/workspace/erudoza-outpolish-plan/batch-b-screenshots/.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { login, logout } from "./helpers";

const planDir = join(process.cwd(), "..", "..", "..", "erudoza-outpolish-plan");
const shotDir = join(planDir, "batch-b-screenshots");
mkdirSync(shotDir, { recursive: true });

async function countAboveFold(page: Page) {
  return page.evaluate(() => {
    const visible = (el: Element) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden"
        && rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
    };
    const primarySet = new Set<Element>();
    for (const el of document.querySelectorAll(".ds-button-primary, .mobile-action-dock a, .mobile-action-dock button")) {
      if (visible(el)) primarySet.add(el);
    }
    return {
      primaryCtas: primarySet.size,
      primaryLabels: [...primarySet].map((el) => (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().replace(/\s+/g, " ").slice(0, 60)),
    };
  });
}

test("starter state @390: exactly one primary CTA above the fold", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile-390", "screenshots are taken on the mobile project");
  const password = process.env.ERUDOZA_E2E_PASSWORD!;
  await login(page, "student.fixture", password);
  await page.goto("/student");
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("hq-starter-action")).toBeVisible();
  await page.waitForTimeout(500);
  const counts = await countAboveFold(page);
  await page.screenshot({ path: join(shotDir, "hq-starter-390.png") });
  writeFileSync(join(shotDir, "hq-starter-counts.json"), JSON.stringify(counts, null, 2));
  expect(counts.primaryCtas, `starter primaries: ${counts.primaryLabels.join(" | ")}`).toBe(1);
  await logout(page);
});

