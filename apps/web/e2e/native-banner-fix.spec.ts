// Banner-spacing fix (KRONO-10, 2026-12-04) — visual verification at 390px.
// The user reported notice banners sitting flush on the card below them
// ("pilled up") on the guest page and the CoachEvents team-quest banner.
// The fix is one shared rule in design-system.css: a .ds-notice stacked
// against a .ds-panel in plain flow gets the standard section gap
// (--er-space-6, 24px). This spec measures the real rendered gap (must be
// 24px, not 0) and screenshots both surfaces in light AND dark mode.
// Runs on the native Miniflare fixture (scripts/e2e-native.mjs), which serves
// the BUILT app from dist-native. Screenshots land in
// ~/workspace/erudoza-outpolish-plan/banner-fix-screenshots/.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const planDir = join(process.cwd(), "..", "..", "..", "erudoza-outpolish-plan");
const shotDir = join(planDir, "banner-fix-screenshots");
mkdirSync(shotDir, { recursive: true });

async function gapBetween(page: Page, upperSelector: string, lowerSelector: string): Promise<number> {
  return page.evaluate(([upperSel, lowerSel]) => {
    const upper = document.querySelector(upperSel);
    const lower = document.querySelector(lowerSel);
    if (!upper || !lower) throw new Error(`missing element: ${upperSel} / ${lowerSel}`);
    const u = upper.getBoundingClientRect();
    const l = lower.getBoundingClientRect();
    return Math.round((l.top - u.bottom) * 10) / 10;
  }, [upperSelector, lowerSelector] as const);
}

async function guestShot(page: Page, scheme: "light" | "dark") {
  await page.goto("/guest");
  // KRONO-12: the guest panel under the notice is now the sampler card.
  await expect(page.getByTestId("sampler-activity-name")).toBeVisible();
  await expect(page.getByTestId("guest-notice")).toBeVisible();
  const gap = await gapBetween(page, "[data-testid='guest-notice']", ".public-content .ds-panel");
  expect(gap, `guest notice->panel gap (${scheme})`).toBe(24);
  await page.screenshot({ path: join(shotDir, `guest-${scheme}-390.png`) });
}

async function coachEventsShot(page: Page, scheme: "light" | "dark") {
  const password = process.env.ERUDOZA_E2E_PASSWORD!;
  await page.goto("/login");
  await page.getByLabel("Email or username").fill("admin@erudoza.local");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(/\/admin$/);
  const insights = page.getByTestId("coach-insights");
  await expect(insights).toBeVisible();
  await insights.getByRole("link", { name: /Team quest/ }).first().click();
  await expect(page).toHaveURL(/\/admin\/practice\?inviteStudentId=/);
  const banner = page.getByText(/Setting up a team quest for/);
  await expect(banner).toBeVisible();
  const gapAbove = await gapBetween(page, "#events > .ds-panel", "#events > .ds-notice");
  const gapBelow = await gapBetween(page, "#events > .ds-notice", "#create-event");
  expect(gapAbove, `coach-events panel->banner gap (${scheme})`).toBe(24);
  expect(gapBelow, `coach-events banner->form-panel gap (${scheme})`).toBe(24);
  await banner.scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(shotDir, `coach-events-banner-${scheme}-390.png`) });
}

test.describe("light mode", () => {
  test("guest page: notice separated from sampler panel by 24px", async ({ page }) => {
    await guestShot(page, "light");
  });
  test("CoachEvents: team-quest banner separated from both panels by 24px", async ({ page }) => {
    await coachEventsShot(page, "light");
  });
});

test.describe("dark mode", () => {
  test.use({ colorScheme: "dark" });
  test("guest page: notice separated from sampler panel by 24px", async ({ page }) => {
    await guestShot(page, "dark");
  });
  test("CoachEvents: team-quest banner separated from both panels by 24px", async ({ page }) => {
    await coachEventsShot(page, "dark");
  });
});
