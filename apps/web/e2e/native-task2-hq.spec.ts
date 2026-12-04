// Task 2 (Combined Plan, Batch B) — HQ one-primary-action verification.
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
import { randomUUID } from "node:crypto";
import { login, logout } from "./helpers";
import { answerCard, json, type StoredSource } from "./study-source-helpers";
import type { ChallengeCard, ContentPack, Me, Student } from "../src/api/types";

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

async function setupSeason(page: Page, difficulty = "Standard") {
  const password = process.env.ERUDOZA_E2E_PASSWORD!;
  await login(page, "admin@erudoza.local", password);
  const me = await json<Me>(page.request, "/api/v1/me");
  const org = `/api/v1/organizations/${me.organizationId}`;
  const packs = await json<ContentPack[]>(page.request, `${org}/content-packs`);
  const pack = packs.find((p) => p.packKey === "dev-daniel")!;
  expect(pack, "dev-daniel fixture pack").toBeTruthy();
  const sources = (await json<StoredSource[]>(page.request, `${org}/content-packs/${pack.id}/source-units`)).sort((a, b) => a.ordinal - b.ordinal).slice(0, 3);
  expect(sources).toHaveLength(3);
  const students = await json<Student[]>(page.request, `${org}/students`);
  const student = students.find((s) => s.userName === "student.fixture")!;
  expect(student, "student.fixture").toBeTruthy();
  const season = await json<{ id: string }>(page.request, `${org}/seasons`, { name: `Task2 ${randomUUID()}`, yearLabel: "2026", ruleProfileKey: "PBE_STYLE_V1" });
  const range = { bookKey: sources[0].bookKey, startChapter: sources[0].chapter, startVerse: sources[0].verse, endChapter: sources[2].chapter, endVerse: sources[2].verse };
  await json(page.request, `${org}/seasons/${season.id}/scope`, { contentPackId: pack.id, includes: [range], excludes: [] });
  await json(page.request, `${org}/seasons/${season.id}/assignments`, { studentUserId: student.userId, contentPackId: pack.id, type: "PrimarySpecialist", difficulty, range });
  await json(page.request, `${org}/seasons/${season.id}/activate`, {});
  await logout(page);
  return { seasonId: season.id, sources };
}

test("Step 7: student sign-in -> first answer submitted (single timed run, Task 0 method)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1440", "task times measured once, on the desktop project");
  const { seasonId, sources } = await setupSeason(page);
  const password = process.env.ERUDOZA_E2E_PASSWORD!;
  const started = Date.now();
  await page.goto("/login");
  await page.getByLabel("Email or username").fill("student.fixture");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(/\/student$/);
  await page.goto(`/student?seasonId=${seasonId}`);
  await expect(page.getByTestId("start-todays-deck")).toBeEnabled();
  const firstResponse = page.waitForResponse((r) => /\/api\/v1\/study\/sessions\/[^/]+\/next$/.test(r.url()));
  await page.getByTestId("start-todays-deck").click();
  const card = (await (await firstResponse).json()) as ChallengeCard;
  await answerCard(page, card, sources);
  const accepted = page.waitForResponse((r) => r.url().endsWith(`/api/v1/study/sessions/${card.sessionId}/attempts`) && r.request().method() === "POST");
  await page.getByTestId("submit-answer").click();
  const result = await (await accepted).json();
  await expect(page.getByTestId("challenge-feedback")).toBeVisible();
  const elapsedMs = Date.now() - started;
  writeFileSync(join(shotDir, "task2-tasktime-student.json"), JSON.stringify({ task: "student sign-in -> first answer submitted", runs: 1, elapsedMs, elapsedSeconds: +(elapsedMs / 1000).toFixed(2), baselineMs: 2808, firstCardActivity: card.activityType, attemptAccepted: !!result, seasonId }, null, 2));
  await logout(page);
});

test("mission state @390: mission step is the one primary CTA above the fold", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile-390", "screenshots are taken on the mobile project");
  const { seasonId } = await setupSeason(page);
  const password = process.env.ERUDOZA_E2E_PASSWORD!;
  await login(page, "student.fixture", password);
  await page.goto(`/student?seasonId=${seasonId}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("start-todays-deck")).toBeVisible();
  await page.waitForTimeout(500);
  const counts = await countAboveFold(page);
  await page.screenshot({ path: join(shotDir, "hq-mission-390.png") });
  writeFileSync(join(shotDir, "hq-mission-counts.json"), JSON.stringify(counts, null, 2));
  expect(counts.primaryCtas, `mission primaries: ${counts.primaryLabels.join(" | ")}`).toBe(1);
  await logout(page);
});

test("mission complete @390: the next assigned passage is the one primary CTA above the fold", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile-390", "screenshots are taken on the mobile project");
  test.setTimeout(300_000);
  const { seasonId, sources } = await setupSeason(page);
  const password = process.env.ERUDOZA_E2E_PASSWORD!;
  await login(page, "student.fixture", password);
  await page.goto(`/student?seasonId=${seasonId}`);
  await expect(page.getByTestId("start-todays-deck")).toBeEnabled();
  const firstResponse = page.waitForResponse((r) => /\/api\/v1\/study\/sessions\/[^/]+\/next$/.test(r.url()));
  await page.getByTestId("start-todays-deck").click();
  let card = (await (await firstResponse).json()) as ChallengeCard;
  const sessionId = card.sessionId;
  for (let index = 0; index < 8; index++) {
    await answerCard(page, card, sources);
    const accepted = page.waitForResponse((r) => r.url().endsWith(`/api/v1/study/sessions/${sessionId}/attempts`) && r.request().method() === "POST");
    await page.getByTestId("submit-answer").click();
    await accepted;
    await expect(page.getByTestId("challenge-feedback")).toBeVisible();
    if (index < 7) {
      const next = page.waitForResponse((r) => r.url().endsWith(`/api/v1/study/sessions/${sessionId}/next`));
      await page.getByTestId("next-card").click();
      card = (await (await next).json()) as ChallengeCard;
    }
  }
  const completed = page.waitForResponse((r) => r.url().endsWith(`/api/v1/study/sessions/${sessionId}/complete`));
  await page.getByTestId("complete-session").click();
  await completed;
  await page.goto(`/student?seasonId=${seasonId}`);
  await page.waitForLoadState("networkidle");
  const primary = page.getByTestId("start-todays-deck");
  await expect(primary).toBeVisible();
  await expect(primary).toHaveAttribute("href", /assignmentId=/);
  await page.waitForTimeout(500);
  const counts = await countAboveFold(page);
  await page.screenshot({ path: join(shotDir, "hq-passage-390.png") });
  writeFileSync(join(shotDir, "hq-passage-counts.json"), JSON.stringify({ ...counts, primaryHref: await primary.getAttribute("href"), primaryLabel: await primary.innerText() }, null, 2));
  expect(counts.primaryCtas, `passage primaries: ${counts.primaryLabels.join(" | ")}`).toBe(1);
  await logout(page);
});
