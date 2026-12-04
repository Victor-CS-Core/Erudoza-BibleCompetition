// Task 3B (Combined Plan) — guest activity sampler verification at 390px.
// Runs on the native Miniflare fixture (scripts/e2e-native.mjs), which
// serves the BUILT app from dist-native. The flow: guest entry -> six seed
// sample questions -> sampler intro (KJV demo labelling + passage) -> all
// five activity cards played with the real answers (read back from the
// sampler endpoint in page context) -> quest-complete panel. Screenshots
// land in ~/workspace/erudoza-outpolish-plan/task3b-screenshots/.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const planDir = join(process.cwd(), "..", "..", "..", "erudoza-outpolish-plan");
const shotDir = join(planDir, "task3b-screenshots");
mkdirSync(shotDir, { recursive: true });

const SEED_ANSWERS = [
  "Not to defile himself",
  "Healthier and better nourished",
  "Knowledge and understanding",
  "In a night vision",
  "Our God",
  "God sent His angel and shut their mouths",
];

interface SamplerCard {
  activityType: string;
  tokens: Array<{ display: string; hidden: boolean; index: number }>;
  choices: string[] | null;
  answerText: string;
  hiddenWords: string[] | null;
}

async function playSamplerFlow(page: Page, scheme: "light" | "dark") {
  await page.goto("/guest");
  await expect(page.getByTestId("guest-question")).toBeVisible();
  for (const answer of SEED_ANSWERS) {
    await page.getByTestId("guest-answer").fill(answer);
    await page.getByTestId("guest-check").click();
    await expect(page.getByTestId("guest-feedback")).toBeVisible();
    await page.getByTestId("guest-next").click();
  }

  // Sampler intro: the demo labelling must be visible before the first card.
  await expect(page.getByTestId("sampler-demo-label")).toContainText(/Demo passage — King James Version \(public domain\)/);
  await expect(page.getByTestId("sampler-passage")).toContainText("The LORD is my shepherd");
  await page.screenshot({ path: join(shotDir, `sampler-intro-${scheme}-390.png`), fullPage: true });

  const sampler = await page.evaluate(async () => {
    const code = sessionStorage.getItem("erudoza.guest.playerCode");
    const response = await fetch("/api/v1/guest/sampler", { headers: { Authorization: `Bearer ${code}` } });
    return response.json();
  }) as { cards: SamplerCard[] };
  expect(sampler.cards).toHaveLength(5);

  await page.getByTestId("sampler-start").click();

  for (const [position, card] of sampler.cards.entries()) {
    await expect(page.getByTestId("sampler-activity-name")).toBeVisible();
    if (card.activityType === "MissingWords") {
      const hidden = card.tokens.filter((t) => t.hidden).sort((a, b) => a.index - b.index);
      for (const [slot] of hidden.entries()) {
        await page.getByLabel(new RegExp(`Blank ${slot + 1} of ${hidden.length}`)).fill(card.hiddenWords?.[slot] ?? "");
      }
      await page.screenshot({ path: join(shotDir, `sampler-fill-blank-${scheme}-390.png`), fullPage: true });
    } else if (card.activityType === "VerseBuilder") {
      const ordered = [...card.tokens].sort((a, b) => card.answerText.indexOf(a.display) - card.answerText.indexOf(b.display));
      for (const token of ordered) {
        await page.getByRole("button", { name: `Add ${token.display}` }).click();
      }
      if (scheme === "light" && position === 1) {
        await page.screenshot({ path: join(shotDir, `sampler-verse-builder-${scheme}-390.png`), fullPage: true });
      }
    } else if (card.activityType === "ReferenceMatch") {
      await page.getByLabel(card.answerText, { exact: true }).click();
    } else if (card.activityType === "WhatComesNext") {
      await page.getByTestId("missing-words-answer").fill(card.answerText);
    } else if (card.activityType === "TrueFalse") {
      await page.getByTestId(`true-false-${card.answerText.toLowerCase()}`).click();
    }
    await page.getByTestId("sampler-check").click();
    await expect(page.getByTestId("sampler-feedback")).toContainText(/That's it/);
    await page.getByTestId("sampler-next").click();
  }

  await expect(page.getByTestId("guest-coach-cta")).toBeVisible();
  await page.screenshot({ path: join(shotDir, `sampler-done-${scheme}-390.png`), fullPage: true });
}

test.describe("light mode", () => {
  test("guest sampler: intro, five cards, finish", async ({ page }) => {
    await playSamplerFlow(page, "light");
  });
});

test.describe("dark mode", () => {
  test.use({ colorScheme: "dark" });
  test("guest sampler: intro, five cards, finish", async ({ page }) => {
    await playSamplerFlow(page, "dark");
  });
});
