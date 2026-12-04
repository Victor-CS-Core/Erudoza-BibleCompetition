// Task 0 (Combined Plan) — Erudoza baseline measurement.
//
// Counts, screenshots, seeded task times and learning proxies, measured on
// the native Miniflare fixture (org + coach admin@erudoza.local + student
// student.fixture; synthetic Daniel pack `dev-daniel`). Results are written
// as JSON + PNG screenshots into ~/workspace/erudoza-outpolish-plan/
// (baseline-results-<project>.json and baseline-screenshots/) for BASELINE.md.
//
// Counting method (applied identically to every surface, stated in
// BASELINE.md):
//  - Interactive above the fold: visible elements matching
//    a, button, input, select, textarea, [role=button], [role=tab],
//    [role=link], [tabindex] whose bounding box intersects the initial
//    viewport before any scroll (window.scrollY === 0). "Visible" = non-zero
//    box, computed display != none and visibility != hidden.
//  - Primary CTAs above the fold: visible elements above the fold carrying
//    the design system's primary button class (.ds-button-primary) OR
//    contained in the ActionDock (.mobile-action-dock), de-duplicated.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { login, logout } from "./helpers";
import { answerCard, json, type StoredSource } from "./study-source-helpers";
import type { ChallengeCard, ContentPack, Me, Student } from "../src/api/types";

const planDir = join(process.cwd(), "..", "..", "..", "erudoza-outpolish-plan");
const shotDir = join(planDir, "baseline-screenshots");
mkdirSync(shotDir, { recursive: true });

const INTERACTIVE = "a, button, input, select, textarea, [role=button], [role=tab], [role=link], [tabindex]";

async function countAboveFold(page: Page) {
  return page.evaluate((interactiveSelector) => {
    const visible = (el: Element) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.display !== "none" && style.visibility !== "hidden"
        && rect.bottom > 0 && rect.top < window.innerHeight && rect.right > 0 && rect.left < window.innerWidth;
    };
    const interactive = [...document.querySelectorAll(interactiveSelector)].filter(visible);
    const primarySet = new Set<Element>();
    for (const el of document.querySelectorAll(".ds-button-primary, .mobile-action-dock a, .mobile-action-dock button")) {
      if (visible(el)) primarySet.add(el);
    }
    return {
      scrollY: window.scrollY,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      interactive: interactive.length,
      interactiveLabels: interactive.map((el) => (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().replace(/\s+/g, " ").slice(0, 60)),
      primaryCtas: primarySet.size,
      primaryLabels: [...primarySet].map((el) => (el.getAttribute("aria-label") || el.textContent || el.tagName).trim().replace(/\s+/g, " ").slice(0, 60)),
    };
  }, INTERACTIVE);
}

type SurfaceResult = {
  surface: string; route: string; actor: string;
  interactive: number; primaryCtas: number; primaryLabels: string[]; interactiveLabels: string[];
  screenshot: string; pageErrors: string[];
};

async function captureSurface(page: Page, project: string, slug: string, surface: string, route: string, actor: string, ready: () => Promise<void>): Promise<SurfaceResult> {
  const errors: string[] = [];
  const onError = (e: Error) => errors.push(e.message);
  page.on("pageerror", onError);
  await page.goto(route);
  await page.waitForLoadState("networkidle");
  await ready().catch(() => undefined);
  await page.waitForTimeout(500);
  const counts = await countAboveFold(page);
  const screenshot = `${slug}-${project}.png`;
  await page.screenshot({ path: join(shotDir, screenshot) });
  page.off("pageerror", onError);
  return { surface, route, actor, interactive: counts.interactive, primaryCtas: counts.primaryCtas, primaryLabels: counts.primaryLabels, interactiveLabels: counts.interactiveLabels, screenshot, pageErrors: errors };
}

function saveResults(project: string, data: unknown) {
  writeFileSync(join(planDir, `baseline-results-${project}.json`), JSON.stringify(data, null, 2));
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
  const season = await json<{ id: string }>(page.request, `${org}/seasons`, { name: `Baseline ${randomUUID()}`, yearLabel: "2026", ruleProfileKey: "PBE_STYLE_V1" });
  const range = { bookKey: sources[0].bookKey, startChapter: sources[0].chapter, startVerse: sources[0].verse, endChapter: sources[2].chapter, endVerse: sources[2].verse };
  await json(page.request, `${org}/seasons/${season.id}/scope`, { contentPackId: pack.id, includes: [range], excludes: [] });
  await json(page.request, `${org}/seasons/${season.id}/assignments`, { studentUserId: student.userId, contentPackId: pack.id, type: "PrimarySpecialist", difficulty, range });
  await json(page.request, `${org}/seasons/${season.id}/activate`, {});
  await logout(page);
  return { seasonId: season.id, sources };
}

test("Step 1+3: above-fold counts, screenshots, guest-path check", async ({ page }, info) => {
  const project = info.project.name;
  const results: Record<string, unknown> = { project, surfaces: [] as SurfaceResult[] };

  // Guest-equivalent check: landing + login expose no guest entry.
  const guestScan: Record<string, { guestTextFound: boolean; textSample: string }> = {};
  for (const route of ["/", "/login"]) {
    await page.goto(route);
    await page.waitForLoadState("networkidle");
    const text = (await page.locator("body").innerText()).replace(/\s+/g, " ");
    guestScan[route] = { guestTextFound: /guest/i.test(text), textSample: text.slice(0, 300) };
  }
  results.guestScan = guestScan;
  results.guestPathExists = Object.values(guestScan).some((g) => g.guestTextFound);

  const surfaces = results.surfaces as SurfaceResult[];

  // Coach surfaces (admin).
  await login(page, "admin@erudoza.local");
  surfaces.push(await captureSurface(page, project, "coach-admin-home", "Coach Admin Home", "/admin", "admin@erudoza.local (Owner)", async () => {
    await expect(page.locator("main").first()).toBeVisible();
  }));
  surfaces.push(await captureSurface(page, project, "students-engagement", "Students / Engagement tab", "/admin/students?tab=engagement", "admin@erudoza.local (Owner)", async () => {
    await expect(page.getByRole("tab", { name: "Engagement" })).toHaveAttribute("aria-selected", "true");
  }));
  await logout(page);

  // Student surfaces.
  await login(page, "student.fixture");
  surfaces.push(await captureSurface(page, project, "student-hq", "Student HQ", "/student", "student.fixture (Student)", async () => {
    await expect(page.locator("main").first()).toBeVisible();
  }));
  surfaces.push(await captureSurface(page, project, "study-empty-state", "Study empty-state / mode select", "/student/study", "student.fixture (Student)", async () => {
    await expect(page.locator("main").first()).toBeVisible();
  }));
  surfaces.push(await captureSurface(page, project, "practice-hub", "Practice Hub", "/student/practice", "student.fixture (Student)", async () => {
    await expect(page.locator("main").first()).toBeVisible();
  }));
  await logout(page);

  saveResults(project, results);
  for (const s of surfaces) expect(s.pageErrors, `${s.surface} page errors`).toEqual([]);
});

test("Step 2(i): student sign-in -> first answer submitted (single timed run)", async ({ page }, info) => {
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
  saveResults("tasktime-student", { task: "student sign-in -> first answer submitted", runs: 1, elapsedMs, elapsedSeconds: +(elapsedMs / 1000).toFixed(2), firstCardActivity: card.activityType, attemptAccepted: !!result, seasonId });
  await logout(page);
});

test("Step 2(ii): coach sign-in -> needs-help (Engagement) identified (single timed run)", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1440", "task times measured once, on the desktop project");
  const password = process.env.ERUDOZA_E2E_PASSWORD!;
  const started = Date.now();
  await page.goto("/login");
  await page.getByLabel("Email or username").fill("admin@erudoza.local");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByTestId("login-submit").click();
  await expect(page).toHaveURL(/\/admin$/);
  await page.waitForLoadState("networkidle");
  // Today's path: Admin Home -> Students -> Engagement tab.
  await page.goto("/admin/students");
  await page.waitForLoadState("networkidle");
  await page.getByRole("tab", { name: "Engagement" }).click();
  await expect(page.getByRole("tab", { name: "Engagement" })).toHaveAttribute("aria-selected", "true");
  // Engagement content rendered: the tab panel is present (rows or empty state).
  await page.waitForTimeout(1000);
  await page.waitForLoadState("networkidle");
  const elapsedMs = Date.now() - started;
  const bodyText = (await page.locator("main").innerText()).replace(/\s+/g, " ").slice(0, 400);
  saveResults("tasktime-coach", { task: "coach sign-in -> needs-help students identified via Admin Home -> Students -> Engagement", runs: 1, elapsedMs, elapsedSeconds: +(elapsedMs / 1000).toFixed(2), engagementRenderedSample: bodyText });
  await logout(page);
});

test("Step 4: learning proxies driven in the fixture", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-1440", "proxies driven once, on the desktop project");
  test.setTimeout(300_000);
  const { seasonId, sources } = await setupSeason(page);
  const password = process.env.ERUDOZA_E2E_PASSWORD!;
  const proxy: Record<string, unknown> = { seasonId };

  await login(page, "student.fixture", password);
  await page.goto(`/student?seasonId=${seasonId}`);
  await expect(page.getByTestId("start-todays-deck")).toBeEnabled();
  const firstResponse = page.waitForResponse((r) => /\/api\/v1\/study\/sessions\/[^/]+\/next$/.test(r.url()));
  await page.getByTestId("start-todays-deck").click();
  let card = (await (await firstResponse).json()) as ChallengeCard;
  const sessionId = card.sessionId;

  // Drive the practice session: answer every card correctly, except that on
  // the first MissingWords (Fill in the Blank) card one hidden blank gets a
  // deliberate one-letter spelling slip, then the spelling-fix second chance
  // is used to correct it.
  let slipsAttempted = 0;
  let slipsFixed = 0;
  let sessionCompleted = false;
  for (let index = 0; index < 8; index++) {
    if (card.activityType === "MissingWords" && slipsAttempted === 0) {
      const source = sources.find((s) => s.citation === card.citation)!;
      const words = source.canonicalText.split(" ");
      const hidden = card.tokens.filter((t) => t.hidden);
      // Correct answers for every blank except the first long-enough word,
      // which gets its last letter dropped (a one-letter slip).
      let slipped = false;
      for (const [ordinal, token] of hidden.entries()) {
        const correct = words[token.index];
        let value = correct;
        if (!slipped && correct.replace(/[^A-Za-z]/g, "").length >= 4) {
          value = correct.slice(0, -1);
          slipped = true;
        }
        await page.getByRole("textbox", { name: `Blank ${ordinal + 1} of ${hidden.length}`, exact: true }).fill(value);
      }
      if (slipped) slipsAttempted = 1;
      const accepted = page.waitForResponse((r) => r.url().endsWith(`/api/v1/study/sessions/${sessionId}/attempts`) && r.request().method() === "POST");
      await page.getByTestId("submit-answer").click();
      await accepted;
      await expect(page.getByTestId("challenge-feedback")).toBeVisible();
      if (slipped) {
        const fixButton = page.getByTestId("fix-spelling");
        if (await fixButton.count()) {
          await fixButton.click();
          // Re-opened blanks are the spelling-eligible ones; fill them correctly.
          const fixInputs = page.getByRole("textbox").and(page.locator(":enabled"));
          const fixCount = await fixInputs.count();
          // The eligible blank's expected word: recompute from the results by
          // filling every re-opened blank with the word the slip truncated —
          // the slip was the correct word minus its last letter, and the only
          // re-opened blank is that one.
          for (let i = 0; i < fixCount; i++) {
            const current = await fixInputs.nth(i).inputValue();
            // Restore by trying the source words that start with the current value.
            const match = words.find((w) => w.startsWith(current) && w.length === current.length + 1);
            if (match) await fixInputs.nth(i).fill(match);
          }
          await page.getByTestId("submit-spelling-fix").click();
          await expect(page.getByTestId("spelling-fix-summary")).toBeVisible();
          const summary = await page.getByTestId("spelling-fix-summary").innerText();
          proxy.spellingFixSummary = summary;
          if (/fixed|corrected/i.test(summary) && !/No blanks corrected/i.test(summary)) slipsFixed = 1;
        } else {
          proxy.spellingFixOffered = false;
        }
      }
    } else {
      await answerCard(page, card, sources);
      const accepted = page.waitForResponse((r) => r.url().endsWith(`/api/v1/study/sessions/${sessionId}/attempts`) && r.request().method() === "POST");
      await page.getByTestId("submit-answer").click();
      await accepted;
      await expect(page.getByTestId("challenge-feedback")).toBeVisible();
    }
    if (index < 7) {
      const next = page.waitForResponse((r) => r.url().endsWith(`/api/v1/study/sessions/${sessionId}/next`));
      await page.getByTestId("next-card").click();
      card = (await (await next).json()) as ChallengeCard;
    }
  }
  const completed = page.waitForResponse((r) => r.url().endsWith(`/api/v1/study/sessions/${sessionId}/complete`));
  await page.getByTestId("complete-session").click();
  const summary = await (await completed).json();
  sessionCompleted = summary?.status === "Completed";
  proxy.practiceSession = { sessionId, completed: sessionCompleted, summary };
  proxy.spellingFix = { slipsAttempted, slipsFixed, rate: slipsAttempted ? slipsFixed / slipsAttempted : null };

  // Review proxy: check whether anything is due, then try to start and
  // complete a Review session. Correct practice answers schedule review in
  // the future (1/3/7/14/30-day ladder), so a fresh fixture may honestly
  // have nothing due — that outcome is recorded, not forced.
  const progress = await json<{ reviewDueCount: number }>(page.request, `/api/v1/progress/me?seasonId=${seasonId}`);
  proxy.reviewDueCountAfterPractice = progress.reviewDueCount;
  let reviewStarted = 0;
  const reviewCompleted = 0;
  if (progress.reviewDueCount > 0) {
    reviewStarted = 1;
    await page.goto(`/student/study?seasonId=${seasonId}&mode=Review&format=Memory`);
    const cardVisible = await page.getByTestId("challenge-card").isVisible().catch(() => false);
    proxy.reviewCardVisible = cardVisible;
    proxy.reviewNote = "reviewDueCount > 0 and a Review session started, but its completion was not driven to the recap in this run (see BASELINE.md)";
  } else {
    proxy.reviewNote = "No review items were due after the driven practice session: correct answers schedule review 1+ days out via nextReview (1/3/7/14/30d), and the fixture seeds no pre-existing mastery history, so no Review session could be started. Completion rate is not measurable in this fixture.";
  }
  proxy.reviewCompletion = { started: reviewStarted, completed: reviewCompleted, rate: reviewStarted ? reviewCompleted / reviewStarted : null };
  saveResults("proxies", proxy);
  await logout(page);
});
