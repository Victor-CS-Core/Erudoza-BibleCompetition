import { expect, test } from "@playwright/test";
import { assertNoOverflow, login, logout, openCommandCenter } from "./helpers";

// KRONO-81 remediation: the command-center navigation redesign changed the
// masthead (brand | search | account cluster with bell + theme toggle),
// replaced dialog pins with a shortcut bar whose items carry Pin/Unpin
// toggles, turned the dialog's pin row into a Quick access recents row,
// and retired the student Progress and Scripture library destinations
// (progress lives on Training HQ; the library lives inside Study).

async function assertHeaderLayout(page: import("@playwright/test").Page) {
  const header = page.locator(".command-masthead");
  const search = header.getByRole("button", { name: "Search sections or actions", exact: true });
  const brand = header.getByRole("link", { name: "Erudoza home", exact: true });
  const account = header.getByRole("button", { name: "Account", exact: true });
  const cluster = header.locator(".command-account-cluster");
  await expect(search).toBeVisible();
  await expect(brand).toBeVisible();
  await expect(account).toBeVisible();
  const [searchBox, brandBox, accountBox, clusterBox] = await Promise.all([search.boundingBox(), brand.boundingBox(), account.boundingBox(), cluster.boundingBox()]);
  const width = page.viewportSize()!.width;
  if (width <= 760) {
    expect(Math.abs(brandBox!.x + brandBox!.width / 2 - width / 2)).toBeLessThan(1);
    expect(searchBox!.x + searchBox!.width).toBeLessThanOrEqual(brandBox!.x);
    expect(brandBox!.x + brandBox!.width).toBeLessThanOrEqual(clusterBox!.x);
    for (const box of [searchBox!, brandBox!, accountBox!]) {
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  } else {
    // Brand, search and the account cluster sit in one row on the shared
    // grid gaps; the search field takes the flexible middle column.
    expect(searchBox!.x - brandBox!.x - brandBox!.width).toBeGreaterThanOrEqual(16);
    expect(searchBox!.x - brandBox!.x - brandBox!.width).toBeLessThanOrEqual(32);
    expect(clusterBox!.x - searchBox!.x - searchBox!.width).toBeGreaterThanOrEqual(16);
    expect(clusterBox!.x - searchBox!.x - searchBox!.width).toBeLessThanOrEqual(32);
    expect(accountBox!.x).toBeGreaterThanOrEqual(clusterBox!.x);
    expect(accountBox!.x + accountBox!.width).toBeLessThanOrEqual(clusterBox!.x + clusterBox!.width + 1);
  }
  await assertNoOverflow(page);
}

test("coach command search navigates, retains pins, and exposes nested actions", async ({ page, isMobile }, info) => {
  await login(page);
  await assertHeaderLayout(page);
  const opener = page.getByRole("button", { name: "Search sections or actions", exact: true });
  await expect(opener).toBeVisible();
  if (isMobile) await opener.click();
  else await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Command center" });
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole("searchbox", { name: "Search navigation" });
  await expect(search).toBeFocused();
  await search.fill("scripture");
  await search.press("ArrowDown");
  await expect(dialog.getByRole("link", { name: "Scripture library", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/admin\/content$/);
  await expect(dialog).not.toBeVisible();

  // Pins live on the shortcut bar now (desktop widths only — the bar is
  // hidden on phones, where the bottom dock takes over). The library is
  // unpinned by default; as the active section it still shows, with a
  // Pin toggle.
  await expect(page.getByTestId("nav-content")).toHaveAttribute("aria-current", "page");
  if (await page.getByTestId("coach-tab-bar").isVisible()) {
    await page.getByRole("button", { name: "Pin Scripture library", exact: true }).click();
    await expect(page.getByRole("button", { name: "Unpin Scripture library", exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("coach-app-shell")).toBeVisible();
    await expect(page.getByTestId("nav-content")).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("button", { name: "Unpin Scripture library", exact: true })).toBeVisible();

    // Unpinning keeps the active section visible; leaving the section
    // removes its shortcut entirely.
    await page.getByRole("button", { name: "Unpin Scripture library", exact: true }).click();
    await expect(page.getByTestId("nav-content")).toHaveAttribute("aria-current", "page");
  }
  await openCommandCenter(page);
  await dialog.locator('a[data-command-result="true"]:not(.command-quick-item)').filter({ hasText: "Seasons" }).click();
  await expect(page).toHaveURL(/\/admin\/seasons$/);
  await expect(page.getByTestId("nav-content")).toHaveCount(0);
  await openCommandCenter(page);
  await dialog.getByRole("button", { name: "Show Seasons options", exact: true }).click();
  await dialog.getByRole("link", { name: "Create season", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/seasons\/new$/);
  await expect(page.getByLabel("Season name")).toBeVisible();
  await assertNoOverflow(page);
  await page.screenshot({ path: info.outputPath("coach-command-context.png"), fullPage: true });

  await page.getByRole("button", { name: "Search sections or actions", exact: true }).click();
  await search.fill("no-such-navigation-7f923");
  await expect(dialog.getByRole("link")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Search sections or actions", exact: true })).toBeFocused();
});

test("student navigation remains one click away and excludes coach commands after account switch", async ({ page }, info) => {
  await login(page);
  await logout(page);
  await login(page, process.env.ERUDOZA_E2E_STUDENT ?? "daniel.student");
  await assertHeaderLayout(page);
  await openCommandCenter(page);
  const dialog = page.getByRole("dialog", { name: "Command center" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Students", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("link", { name: "Scripture library", exact: true })).toHaveCount(0);
  await expect(dialog.locator('a[href^="/admin"]')).toHaveCount(0);
  await dialog.getByRole("searchbox", { name: "Search navigation" }).fill("study");
  await dialog.locator('a[data-command-result="true"]').filter({ hasText: "Study" }).first().click();
  await expect(page).toHaveURL(/\/student\/study$/);
  await expect(page.getByTestId("nav-academy-learner")).toHaveAttribute("aria-current", "page");
  const dock = page.getByRole("navigation", { name: "Mobile navigation", exact: true });
  if (await dock.isVisible()) {
    await dock.getByRole("link", { name: "HQ", exact: true }).click();
  } else {
    await page.getByTestId("learner-tab-home").click();
  }
  await expect(page.getByRole("heading", { name: "Welcome to your PBE training HQ", exact: true })).toBeVisible();
  await assertNoOverflow(page);
  await page.screenshot({ path: info.outputPath("student-command-home.png"), fullPage: true });
});
