import { expect, test } from "@playwright/test";
import { assertNoOverflow, login, logout } from "./helpers";

// KRONO-81 remediation: the wiki split into a public wiki (/wiki, scope
// "public") and the signed-in workspace help (/help, scope "app") after this
// spec was written. The authenticated flows below run against /help; the
// public surface keeps its own checks at /wiki.

test("coach can search and browse the authenticated wiki", async ({ page }, info) => {
  await login(page);
  const runtimeErrors: string[] = [];
  page.on("pageerror", error => runtimeErrors.push(error.message));

  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/help?q=assignment");
    await expect(page.getByRole("heading", { name: "Help", exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("searchbox", { name: "Search help", exact: true })).toHaveValue("assignment", { timeout: 15_000 });
    await expect(page.getByText(/guides? match/)).toBeVisible();
    const assignmentSummary = page.locator("details.wiki-article > summary").filter({ hasText: "Assignments and chapter plans" }).first();
    const assignmentArticle = assignmentSummary.locator("..");
    await assignmentSummary.click();
    await expect(assignmentArticle.getByRole("link", { name: "Coach assignments", exact: true })).toHaveAttribute("href", "/admin/assignments");
    if (info.project.name === "chromium" && width === 1440) await page.screenshot({ path: info.outputPath("coach-wiki-assignment.png"), fullPage: true });
    // The assignments guide carries no screenshot; the seasons guide does —
    // the screenshot rendering check lives there.
    await page.goto("/help?q=season");
    const seasonSummary = page.locator("details.wiki-article > summary").filter({ hasText: "Season setup and lifecycle" }).first();
    await seasonSummary.click();
    const images = page.locator(".wiki-article[open] .wiki-screenshot img");
    expect(await images.count()).toBeGreaterThan(0);
    expect(await images.evaluateAll(elements => elements.every(element => (element as HTMLImageElement).complete && (element as HTMLImageElement).naturalWidth > 0))).toBeTruthy();
    await assertNoOverflow(page);
  }

  // Audience filter: Coach-only guides stay, Shared guides leave the results.
  await page.goto("/help");
  await page.getByRole("button", { name: "Coach", exact: true }).click();
  await expect(page.locator("details.wiki-article > summary").filter({ hasText: "Coach overview and student coverage" }).first()).toBeVisible();
  await expect(page.locator("details.wiki-article > summary").filter({ hasText: "Assignments and chapter plans" })).toHaveCount(0);
  await page.goto("/admin");
  await logout(page);
  // The signed-in help closes when signed out; the public wiki stays open.
  await page.goto("/help");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/wiki");
  await expect(page.getByRole("heading", { name: "Erudoza wiki", exact: true })).toBeVisible();
  expect(runtimeErrors).toEqual([]);
});

test("student can open the wiki and search shared explanations", async ({ page }, info) => {
  await login(page, process.env.ERUDOZA_E2E_STUDENT ?? "daniel.student");
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/help?q=assignment");
    await expect(page.locator("#wiki-main").getByText("Student workspace", { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("details.wiki-article > summary").filter({ hasText: "Assignments and chapter plans" }).first()).toBeVisible();
    await assertNoOverflow(page);
    if (info.project.name === "chromium" && width === 1440) await page.screenshot({ path: info.outputPath("student-wiki-privacy.png"), fullPage: true });
    // The privacy guide lives in the public wiki, which stays readable
    // while signed in.
    await page.goto("/wiki?q=privacy");
    await expect(page.locator("details.wiki-article > summary").filter({ hasText: "Privacy, permissions, and saved data" }).first()).toBeVisible();
    await assertNoOverflow(page);
  }
});
