/** KRONO-4 Task 6: weak-first Review ordering classes, read from the Mastery
 * record's persisted `lastScore`. The interval engine (`nextReview` in
 * engine.ts) already exists and decides WHEN a verse is due; these classes
 * only decide the ORDER due verses are frozen and served in — the engine is
 * not re-tuned. A record with no `lastScore` (written before the field
 * existed) is unclassed and orders with the graduated class by due date;
 * no score is ever invented for it. */
export const reviewClassOf = (lastScore?: number): 1 | 2 | 3 =>
  lastScore === undefined ? 3 : lastScore < 50 ? 1 : lastScore < 100 ? 2 : 3;

export const byWeakFirst = (
  a: { lastScore?: number; reviewDueAt: string; knowledgeUnitId: string },
  b: { lastScore?: number; reviewDueAt: string; knowledgeUnitId: string },
): number =>
  reviewClassOf(a.lastScore) - reviewClassOf(b.lastScore) ||
  a.reviewDueAt.localeCompare(b.reviewDueAt) ||
  a.knowledgeUnitId.localeCompare(b.knowledgeUnitId);
