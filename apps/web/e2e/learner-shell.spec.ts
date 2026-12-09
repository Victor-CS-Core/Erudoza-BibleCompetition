import { expect, test } from "@playwright/test";
import { login, assertNoOverflow } from "./helpers";

// KRONO-81 remediation: the standalone Your progress page was retired —
// progress lives on Training HQ now, and the learner menu offers Study
// where it once offered Progress. The flow below keeps the original
// intent: leave HQ through the menu, come back, and land on the progress
// summary on HQ itself.
test("learner menu navigates away and back to Training HQ progress on phone widths", async ({ page }) => {
  await login(page, process.env.ERUDOZA_E2E_STUDENT ?? "daniel.student", process.env.ERUDOZA_E2E_PASSWORD!);
  for (const width of [320, 375, 430]) {
    await page.setViewportSize({ width, height: 812 });
    const dock = page.getByRole("navigation", { name: "Mobile navigation", exact: true });
    await dock.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("dialog", { name: "Command center", exact: true }).locator('a[data-command-result="true"]:not(.command-quick-item)').filter({ hasText: "Study" }).click();
    await expect(page).toHaveURL(/\/student\/study$/);
    await expect(dock.getByRole("link", { name: "Study", exact: true })).toHaveAttribute("aria-current", "page");
    await assertNoOverflow(page);
    await dock.getByRole("link", { name: "HQ", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Training HQ" })).toBeVisible();
    await page.getByTestId("more-ways-to-practice").locator("> summary").click();
    await page.locator("details.progress-disclosure > summary").click();
    await expect(page.getByTestId("progress-attempts")).toBeVisible();
    await expect(dock.getByRole("link", { name: "HQ", exact: true })).toHaveAttribute("aria-current", "page");
    await assertNoOverflow(page);
  }
});
