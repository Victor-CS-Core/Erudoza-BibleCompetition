// Task 3B (Combined Plan) — guest activity sampler verification at 390px.
// KRONO-12 (2026-12-04): the sampler IS the guest demo now — the six seed
// sample questions and the sampler intro gate are gone. The flow: guest
// entry -> FIRST screen is activity card 1 with the KJV demo labelling +
// passage on the same screen -> all five activity cards played with the
// real answers (read back from the sampler endpoint in page context) ->
// quest-complete panel. Runs on the native Miniflare fixture
// (scripts/e2e-native.mjs), which serves the BUILT app from dist-native.
// Screenshots land in ~/workspace/ship-guest-demo-rework/screenshots/.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const planDir = join(process.cwd(), "..", "..", "..", "ship-guest-demo-rework");
const shotDir = join(planDir, "screenshots");
mkdirSync(shotDir, { recursive: true });

interface SamplerCard {
  activityType: string;
  tokens: Array<{ display: string; hidden: boolean; index: number }>;
  choices: string[] | null;
  answerText: string;
  hiddenWords: string[] | null;
}

async function playSamplerFlow(page: Page, scheme: "light" | "dark") {
  await page.goto("/guest");
  // KRONO-12 first screen: an activity card, NOT sample questions — and the
  // KJV demo labelling + passage share that first screen.
  await expect(page.getByTestId("sampler-activity-name")).toBeVisible();
  await expect(page.getByTestId("guest-question")).toHaveCount(0);
  await expect(page.getByTestId("sampler-demo-label")).toContainText(/Demo passage — King James Version \(public domain\)/);
  await expect(page.getByTestId("sampler-passage")).toContainText("The LORD is my shepherd");
  await page.screenshot({ path: join(shotDir, `guest-first-screen-${scheme}-390.png`), fullPage: true });

  const sampler = await page.evaluate(async () => {
    const code = sessionStorage.getItem("erudoza.guest.playerCode");
    const response = await fetch("/api/v1/guest/sampler", { headers: { Authorization: `Bearer ${code}` } });
    return response.json();
  }) as { cards: SamplerCard[] };
  expect(sampler.cards).toHaveLength(5);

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
  test("guest demo: first screen is card 1, five cards, finish", async ({ page }) => {
    await playSamplerFlow(page, "light");
  });
});

test.describe("dark mode", () => {
  test.use({ colorScheme: "dark" });
  test("guest demo: first screen is card 1, five cards, finish", async ({ page }) => {
    await playSamplerFlow(page, "dark");
  });
});
