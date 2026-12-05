// KRONO-12 (2026-12-04) — in-card stacking gaps at 390px, light + dark.
// KRONO-10 separated notice->panel BETWEEN cards; the user's Dec 4 phone
// screenshot showed the same pile-up INSIDE the guest card (answer input
// flush on the Check answer button). This spec measures the real rendered
// gaps on the guest demo surface for every in-card adjacency class that
// surface contains. Coverage honesty (technical audit): the rule-driven
// measurements are caption->notice, notice->passage (.ds-stack opt-in),
// passage->check (via .ds-button-row), check->skip horizontal, panel->
// player-code caption, and done CTA->caption — those fail if the shared
// design-system rules are removed. Two measurements are regression guards
// for component-owned spacing that predates the rule: feedback->next
// (GuestSampler's own grid gap) and label->textarea (ChallengeInput's own
// Tailwind rhythm) — they prove the rendered outcome on this surface, not
// the shared rule.
// Runs on the native Miniflare fixture (built app from dist-native).
// Screenshots land in ~/workspace/ship-guest-demo-rework/screenshots/.
import { expect, test, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const shotDir = join(process.cwd(), "..", "..", "..", "ship-guest-demo-rework", "screenshots");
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

async function marginTopOf(page: Page, selector: string): Promise<number> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error(`missing element: ${sel}`);
    return parseFloat(getComputedStyle(el).marginTop);
  }, selector);
}

interface SamplerCard {
  activityType: string;
  tokens: Array<{ display: string; hidden: boolean; index: number }>;
  choices: string[] | null;
  answerText: string;
  hiddenWords: string[] | null;
}

async function measureGuestStack(page: Page, scheme: "light" | "dark") {
  await page.goto("/guest");
  await expect(page.getByTestId("sampler-activity-name")).toBeVisible();

  // caption -> notice inside the sampler panel: 12px (space-3 stack step).
  expect(await marginTopOf(page, "[data-testid='sampler-demo-label']"), `caption->notice margin (${scheme})`).toBe(12);
  // notice -> passage block inside the sampler panel: 12px.
  const noticeGap = await gapBetween(page, "[data-testid='sampler-demo-label']", "[data-testid='sampler-passage']");
  expect(noticeGap, `notice->passage gap (${scheme})`).toBe(12);
  // card body -> Check answer: never flush (>= 12px cumulative), AND the
  // button row's own margin is exactly the 12px stack step — the margin
  // assertion is the rule-isolating one (the cumulative gap includes the
  // MissingWords block, so it alone could not fail if the rule vanished).
  const bodyGap = await gapBetween(page, "[data-testid='sampler-passage']", "[data-testid='sampler-check']");
  expect(bodyGap, `passage->check gap (${scheme})`).toBeGreaterThanOrEqual(12);
  expect(await marginTopOf(page, ".ds-button-row"), `button-row margin (${scheme})`).toBe(12);
  // button -> button: Check and Skip sit side by side in the shared button
  // row — measure the rendered HORIZONTAL gap (a margin-top assertion here
  // passed while the buttons still touched side-to-side; product audit).
  const checkBox = await page.getByTestId("sampler-check").boundingBox();
  const skipBox = await page.getByTestId("sampler-skip").boundingBox();
  expect(checkBox && skipBox, `button boxes (${scheme})`).toBeTruthy();
  expect(Math.round(skipBox!.x - (checkBox!.x + checkBox!.width)), `check->skip horizontal gap (${scheme})`).toBe(12);
  // panel -> player-code caption under it: 12px, not flush on the panel border.
  const captionGap = await gapBetween(page, ".ds-panel:has([data-testid='sampler-activity-name'])", "[data-testid='guest-code']");
  expect(captionGap, `panel->code caption gap (${scheme})`).toBe(12);
  await page.screenshot({ path: join(shotDir, `guest-stack-card1-${scheme}-390.png`) });

  const sampler = await page.evaluate(async () => {
    const code = sessionStorage.getItem("erudoza.guest.playerCode");
    const response = await fetch("/api/v1/guest/sampler", { headers: { Authorization: `Bearer ${code}` } });
    return response.json();
  }) as { cards: SamplerCard[] };
  expect(sampler.cards).toHaveLength(5);

  for (const card of sampler.cards) {
    if (card.activityType === "MissingWords") {
      const hidden = card.tokens.filter((t) => t.hidden).sort((a, b) => a.index - b.index);
      for (const [slot] of hidden.entries()) {
        await page.getByLabel(new RegExp(`Blank ${slot + 1} of ${hidden.length}`)).fill(card.hiddenWords?.[slot] ?? "");
      }
    } else if (card.activityType === "VerseBuilder") {
      const ordered = [...card.tokens].sort((a, b) => card.answerText.indexOf(a.display) - card.answerText.indexOf(b.display));
      for (const token of ordered) {
        await page.getByRole("button", { name: `Add ${token.display}` }).click();
      }
    } else if (card.activityType === "ReferenceMatch") {
      await page.getByLabel(card.answerText, { exact: true }).click();
    } else if (card.activityType === "WhatComesNext") {
      // label -> control inside the card: the textarea keeps its 8px step.
      expect(await marginTopOf(page, "[data-testid='missing-words-answer']"), `label->textarea margin (${scheme})`).toBe(8);
      await page.getByTestId("missing-words-answer").fill(card.answerText);
    } else if (card.activityType === "TrueFalse") {
      await page.getByTestId(`true-false-${card.answerText.toLowerCase()}`).click();
    }
    await page.getByTestId("sampler-check").click();
    await expect(page.getByTestId("sampler-feedback")).toBeVisible();
    // notice -> button in the feedback stack: 12px.
    const feedbackGap = await gapBetween(page, "[data-testid='sampler-feedback']", "[data-testid='sampler-next']");
    expect(feedbackGap, `feedback->next gap (${scheme})`).toBe(12);
    await page.getByTestId("sampler-next").click();
  }

  // Done panel: CTA button -> caption text = 12px shared stack step.
  await expect(page.getByTestId("guest-coach-cta")).toBeVisible();
  expect(await marginTopOf(page, ".public-content .ds-panel .ds-caption"), `done CTA->caption margin (${scheme})`).toBe(12);
  await page.screenshot({ path: join(shotDir, `guest-stack-done-${scheme}-390.png`) });
}

test.describe("light mode", () => {
  test("guest demo in-card stack gaps", async ({ page }) => {
    await measureGuestStack(page, "light");
  });
});

test.describe("dark mode", () => {
  test.use({ colorScheme: "dark" });
  test("guest demo in-card stack gaps", async ({ page }) => {
    await measureGuestStack(page, "dark");
  });
});
