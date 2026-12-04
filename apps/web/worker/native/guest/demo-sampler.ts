import { generateActivity, toCardDto, type ActivityType, type SourceUnit } from "../study/engine";

/**
 * Guest activity sampler (Task 3B, Combined Plan). The Task 3 guest quest
 * serves sample QUESTIONS only, because the five study activity types are
 * generated from verse text and guests can never receive NKJV verse text.
 * The sampler closes that gap with ONE short public-domain passage: the
 * King James Version of Psalm 23:1–3. Psalm is outside the 2027 PBE season
 * books (Mark, 1–2 Peter, 1–3 John), and the KJV text is public domain, so
 * serving it to guests breaks no licence and leaks no bank material.
 *
 * The demo text lives ONLY in this module: it is never written to the
 * PublicQuestions store, never mixed with the bank, and never stored in
 * GuestSessions. Cards are generated per request by the EXISTING study
 * engine (generateActivity + toCardDto — the same pure code path and the
 * same client DTO shape as signed-in study), from fixed demo source units,
 * so generation is deterministic and writes nothing: no session, no
 * attempts, no progress, no XP.
 */
export const DEMO_PASSAGE = {
  citation: "Psalm 23:1–3",
  translation: "King James Version (public domain)",
  label: "Demo passage — King James Version (public domain). Try each activity type; PBE uses the NKJV, which is why full passages stay inside signed-in Erudoza.",
  verses: [
    { citation: "Psalm 23:1", text: "The LORD is my shepherd; I shall not want." },
    { citation: "Psalm 23:2", text: "He maketh me to lie down in green pastures: he leadeth me beside the still waters." },
    { citation: "Psalm 23:3", text: "He restoreth my soul: he leadeth me in the paths of righteousness for his name's sake." },
  ],
} as const;

// Fixed GUID-shaped ids: the engine's deterministic seed requires GUID
// source/session ids, and fixed ids keep every guest's sampler identical.
const DEMO_SESSION_ID = "23000000-0000-4000-8000-0000000000aa";
const verseUnit = (verse: number, citation: string, text: string): SourceUnit => ({
  id: `23000000-0000-4000-8000-00000000000${verse}`,
  citationLabel: citation,
  canonicalText: text,
});
const SOURCE = verseUnit(1, DEMO_PASSAGE.verses[0].citation, DEMO_PASSAGE.verses[0].text);
const NEXT = verseUnit(2, DEMO_PASSAGE.verses[1].citation, DEMO_PASSAGE.verses[1].text);
const ALTERNATE = verseUnit(3, DEMO_PASSAGE.verses[2].citation, DEMO_PASSAGE.verses[2].text);

/** Content words from the later demo verses: the pool the engine swaps into
 *  a False statement, and the citation distractors for Reference Match. */
const TRUE_FALSE_WORD_POOL = ["maketh", "pastures", "leadeth", "waters", "restoreth", "soul", "paths", "righteousness"];
const DISTRACTOR_CITATIONS = ["Psalm 23:2", "Psalm 23:3", "Psalm 1:1", "Psalm 24:1"];

export const SAMPLER_ACTIVITY_TYPES: ActivityType[] = ["MissingWords", "VerseBuilder", "ReferenceMatch", "WhatComesNext", "TrueFalse"];

export interface DemoSamplerCard extends ReturnType<typeof toCardDto> {
  activityType: ActivityType;
  /** Canonical answer for on-device checking — the same pattern as the
   *  guest questions' acceptedAnswerText. Nothing is checked or stored
   *  server-side; a sampler attempt writes no rows anywhere. */
  answerText: string;
  hiddenWords: string[] | null;
}

export interface DemoSampler {
  passage: typeof DEMO_PASSAGE;
  cards: DemoSamplerCard[];
}

export function buildDemoSampler(): DemoSampler {
  const cards = SAMPLER_ACTIVITY_TYPES.map((type, index) => {
    const generated = generateActivity(type, {
      sourceUnit: SOURCE,
      knowledgeUnitId: "demo-psalm-23-1",
      knowledgeUnitKind: "ExactVerseText",
      sessionId: DEMO_SESSION_ID,
      sequence: index + 1,
      difficulty: 1,
      mode: "Practice",
      ruleProfile: { studyAllowMultipleChoice: true, simulationAllowMultipleChoice: true, simulationAllowTrueFalse: true },
      nextSourceUnit: NEXT,
      nextKnowledgeUnitId: "demo-psalm-23-2",
      alternateSourceUnit: ALTERNATE,
      distractorCitations: DISTRACTOR_CITATIONS,
      trueFalseWordPool: TRUE_FALSE_WORD_POOL,
    });
    const dto = toCardDto(generated, { id: `demo-${type.toLowerCase()}`, sessionId: DEMO_SESSION_ID, sequence: index + 1, total: SAMPLER_ACTIVITY_TYPES.length }, SOURCE);
    return {
      ...dto,
      activityType: type,
      answerText: generated.answerKey.canonicalAnswer,
      hiddenWords: generated.answerKey.hiddenWords ?? null,
    };
  });
  return { passage: DEMO_PASSAGE, cards };
}
