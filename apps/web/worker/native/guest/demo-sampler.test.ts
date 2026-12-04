// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNativeTestApp } from "../test-runtime";
import { buildDemoSampler, DEMO_PASSAGE } from "./demo-sampler";
import type { ActivityType } from "../study/engine";

let app: Awaited<ReturnType<typeof createNativeTestApp>>;
beforeEach(async () => { app = await createNativeTestApp(); }, 30_000);
afterEach(async () => { await app?.runtime.dispose(); });

const ORIGIN = { Origin: "https://erudoza.test" };
async function guestCode(): Promise<string> {
  const response = await app.fetch("/api/v1/guest/sessions", { method: "POST", headers: ORIGIN });
  expect(response.status).toBe(201);
  const body = await response.json() as { playerCode: string };
  return body.playerCode;
}
const asGuest = (code: string) => ({ ...ORIGIN, Authorization: `Bearer ${code}` });

interface SamplerCard {
  id: string; activityType: string; citation: string; prompt: string;
  tokens: Array<{ display: string; hidden: boolean; index: number }>;
  choices: string[] | null; answerText: string; hiddenWords?: string[] | null;
}
interface SamplerBody {
  passage: { citation: string; translation: string; label: string; verses: Array<{ citation: string; text: string }> };
  cards: SamplerCard[];
}

const ALL_TYPES: ActivityType[] = ["MissingWords", "VerseBuilder", "ReferenceMatch", "WhatComesNext", "TrueFalse"];
const SEASON_BOOKS = ["Mark", "1 Peter", "2 Peter", "1 John", "2 John", "3 John"];

describe("demo sampler builder (pure)", () => {
  it("builds exactly one card per activity type, all five present, deterministically", () => {
    const first = buildDemoSampler();
    const second = buildDemoSampler();
    expect(first).toEqual(second);
    expect(first.cards).toHaveLength(5);
    expect(first.cards.map((c) => c.activityType).sort()).toEqual([...ALL_TYPES].sort());
    for (const card of first.cards) {
      expect(card.answerText.trim().length).toBeGreaterThan(0);
      expect(card.prompt.trim().length).toBeGreaterThan(0);
    }
    const missing = first.cards.find((c) => c.activityType === "MissingWords")!;
    expect(missing.hiddenWords?.length).toBeGreaterThanOrEqual(1);
    expect(missing.tokens.some((t) => t.hidden)).toBe(true);
    const reference = first.cards.find((c) => c.activityType === "ReferenceMatch")!;
    expect(reference.choices).toContain("Psalm 23:1");
    expect((reference.choices ?? []).length).toBeGreaterThanOrEqual(2);
  });

  it("uses a public-domain KJV demo passage outside the 2027 PBE season books", () => {
    expect(DEMO_PASSAGE.translation).toMatch(/King James Version/);
    expect(DEMO_PASSAGE.translation).toMatch(/public domain/i);
    for (const book of SEASON_BOOKS) {
      expect(DEMO_PASSAGE.citation.startsWith(book)).toBe(false);
      for (const verse of DEMO_PASSAGE.verses) expect(verse.citation.startsWith(book)).toBe(false);
    }
    // KJV wording (maketh/leadeth), not the NKJV's modernised verbs.
    const allText = DEMO_PASSAGE.verses.map((v) => v.text).join(" ");
    expect(allText).toContain("maketh");
    expect(allText).not.toContain("He makes me to lie down");
  });
});

describe("guest sampler endpoint", () => {
  it("requires a guest code: missing and unknown codes are denied", async () => {
    expect((await app.fetch("/api/v1/guest/sampler", { headers: ORIGIN })).status).toBe(401);
    expect((await app.fetch("/api/v1/guest/sampler", { headers: asGuest("ZZZZZZZZ") })).status).toBe(401);
  });

  it("serves the labelled KJV demo passage and exactly the five sampler cards", async () => {
    const code = await guestCode();
    const response = await app.fetch("/api/v1/guest/sampler", { headers: asGuest(code) });
    expect(response.status).toBe(200);
    const body = await response.json() as SamplerBody;
    expect(body.passage.translation).toMatch(/King James Version \(public domain\)/);
    expect(body.passage.label).toMatch(/Demo passage/);
    expect(body.cards).toHaveLength(5);
    expect(body.cards.map((c) => c.activityType).sort()).toEqual([...ALL_TYPES].sort());
  });

  it("gate (a): sampler and question payloads carry no evidence field and no NKJV/bank text — the only verse text is the labelled KJV demo", async () => {
    const code = await guestCode();
    const samplerRaw = await (await app.fetch("/api/v1/guest/sampler", { headers: asGuest(code) })).text();
    const questionsRaw = await (await app.fetch("/api/v1/guest/questions", { headers: asGuest(code) })).text();
    for (const raw of [samplerRaw, questionsRaw]) {
      expect(raw).not.toContain("\"evidence\"");
      expect(raw).not.toContain("SEED-EVIDENCE");
      expect(raw).not.toContain("canonicalText");
    }
    // The sampler's verse text is the KJV demo (archaic verbs), never the
    // NKJV rendering of the same verses.
    expect(samplerRaw).toContain("The LORD is my shepherd");
    expect(samplerRaw).toContain("maketh");
    expect(samplerRaw).not.toContain("He makes me to lie down");
    expect(samplerRaw).not.toContain("He leads me beside");
  });

  it("gate (b): the demo passage text never enters the PublicQuestions or GuestSessions tables", async () => {
    const code = await guestCode();
    await app.fetch("/api/v1/guest/sampler", { headers: asGuest(code) });
    await app.fetch("/api/v1/guest/questions", { headers: asGuest(code) });
    const pub = await app.db.prepare("SELECT * FROM PublicQuestions").all<Record<string, unknown>>();
    const sess = await app.db.prepare("SELECT * FROM GuestSessions").all<Record<string, unknown>>();
    for (const dump of [JSON.stringify(pub.results), JSON.stringify(sess.results)]) {
      expect(dump).not.toContain("shepherd");
      expect(dump).not.toContain("maketh");
      expect(dump).not.toContain("Psalm");
    }
  });

  it("gate: playing the sampler writes no progress, XP, or any Records rows", async () => {
    const before = await app.db.prepare("SELECT COUNT(*) AS n FROM Records").first<{ n: number }>();
    const code = await guestCode();
    await app.fetch("/api/v1/guest/sampler", { headers: asGuest(code) });
    await app.fetch("/api/v1/guest/sampler", { headers: asGuest(code) });
    const after = await app.db.prepare("SELECT COUNT(*) AS n FROM Records").first<{ n: number }>();
    expect(after!.n).toBe(before!.n);
    const xpKinds = await app.db.prepare("SELECT COUNT(*) AS n FROM Records WHERE kind LIKE '%attempt%' OR kind LIKE '%mastery%' OR kind LIKE '%xp%'").first<{ n: number }>();
    expect(xpKinds!.n).toBe(0);
    // No write route exists on the sampler surface either.
    const post = await app.fetch("/api/v1/guest/sampler", {
      method: "POST", headers: { ...asGuest(code), "Content-Type": "application/json" }, body: JSON.stringify({ answer: "x" }),
    });
    expect([404, 405]).toContain(post.status);
  });
});
