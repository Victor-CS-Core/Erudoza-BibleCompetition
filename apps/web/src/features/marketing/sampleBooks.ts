/**
 * Canonical season/book map for the public sample-question pages
 * (Combined Plan Task 16). This module is the single client-side source:
 * SampleQuestionsPage, the question-editor flag control, and their tests
 * all import it. The worker mirrors the same map as its allowlist in
 * worker/native/public/public-questions.ts (PUBLIC_SAMPLE_SEASONS); a test
 * on each side pins the identical list so the two cannot drift apart.
 *
 * `name` is the canonical display name — the exact string stored in the
 * PublicQuestions.book column by the flagging action. Pages are addressed
 * by `slug`; the worker translates slug -> name before reading the store.
 */
export interface SampleBook {
  slug: string;
  name: string;
}

export interface SampleSeason {
  slug: string;
  books: SampleBook[];
}

export const SAMPLE_SEASONS: SampleSeason[] = [
  {
    slug: "pbe-2027",
    books: [
      { slug: "mark", name: "Mark" },
      { slug: "1-peter", name: "1 Peter" },
      { slug: "2-peter", name: "2 Peter" },
      { slug: "1-john", name: "1 John" },
      { slug: "2-john", name: "2 John" },
      { slug: "3-john", name: "3 John" },
    ],
  },
];

/** The season whose books the flag control offers today. */
export const CURRENT_SAMPLE_SEASON: SampleSeason = SAMPLE_SEASONS[0];

export function findSampleBook(
  seasonSlug: string | undefined,
  bookSlug: string | undefined,
): { season: SampleSeason; book: SampleBook } | null {
  const season = SAMPLE_SEASONS.find((s) => s.slug === seasonSlug);
  const book = season?.books.find((b) => b.slug === bookSlug);
  return season && book ? { season, book } : null;
}
