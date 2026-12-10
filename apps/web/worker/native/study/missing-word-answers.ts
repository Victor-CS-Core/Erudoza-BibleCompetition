import { normalizeText, type Token } from './engine';

export interface MissingWordAnswer { index: number; text: string }
export interface MissingWordResult { index: number; isCorrect: boolean; expected: string; spelling: boolean; /** KRONO-97: true only when the slip owes its spelling classification to Easy typing alone (the widened class below) — the seam-paid half. The spelling-fix recompute reads this off fresh evaluations of the original and merged answer sets to preserve those halves; it is never trusted from a stored payload. */ forgiven: boolean }

/** Spelling near-miss rule — the worker twin of the client's
 * `isSpellingPair` in src/features/student/wordDiff.ts (the worker cannot
 * import client code, so the rule is duplicated here and must be kept in
 * step with it): both words at least 3 letters after the client's word
 * normalization (lowercase, strip .,;:!? and quote marks), Damerau-
 * Levenshtein (optimal string alignment) distance <= 1 for words up to 5
 * letters, <= 2 for longer words, and never more than a third of the
 * longer word. Feedback-only: it never changes a slot's score. */
const normalizeSpellingWord = (word: string) => word.toLowerCase().replace(/[.,;:!?"“”‘’]/g, '');

function spellingEditDistance(a: string, b: string): number {
  const rows = a.length + 1, cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

export function isSpellingNearMiss(expectedWord: string, submittedWord: string): boolean {
  const a = normalizeSpellingWord(expectedWord), b = normalizeSpellingWord(submittedWord);
  if (!a || !b || a === b) return false;
  const longer = Math.max(a.length, b.length);
  if (Math.min(a.length, b.length) < 3) return false;
  const limit = longer <= 5 ? 1 : 2;
  const distance = spellingEditDistance(a, b);
  return distance <= limit && distance <= Math.ceil(longer / 3);
}

const QWERTY_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

/** True when the two normalized words differ by exactly one substitution of
 * neighbouring keys on the same QWERTY row. Such a substitution is also a
 * Damerau-Levenshtein distance of 1; the named check exists so the
 * keyboard-slip class is explicit (and pinned by tests), not emergent. */
export function isQwertyAdjacentSubstitution(a: string, b: string): boolean {
  if (a.length !== b.length || a === b) return false;
  let diff = -1;
  for (let i = 0; i < a.length; i++) { if (a[i] !== b[i]) { if (diff >= 0) return false; diff = i; } }
  if (diff < 0) return false;
  const x = a[diff], y = b[diff];
  return QWERTY_ROWS.some(row => { const xi = row.indexOf(x), yi = row.indexOf(y); return xi >= 0 && yi >= 0 && Math.abs(xi - yi) === 1; });
}

/** KRONO-4 Task 8 (Easy typing): the widened slip class. A non-exact answer
 * is forgiven — classified as a spelling slip, joining the existing second
 * chance — when its Damerau-Levenshtein distance from the expected word is
 * exactly 1 and both words are at least 2 letters after normalization
 * (today's spelling class requires 3). It never changes a slot's
 * isCorrect; with the setting on, the score seam below pays a forgiven
 * slot half its blank at first grading (approved by Victor 2026-12-07). */
export function isEasyTypingForgiven(expectedWord: string, submittedWord: string): boolean {
  const a = normalizeSpellingWord(expectedWord), b = normalizeSpellingWord(submittedWord);
  if (!a || !b || a === b) return false;
  if (Math.min(a.length, b.length) < 2) return false;
  return spellingEditDistance(a, b) === 1 || isQwertyAdjacentSubstitution(a, b);
}

export function evaluateMissingWordAnswers(tokens: Token[], answers: MissingWordAnswer[], options?: { easyTyping?: boolean }): {
  isCorrect: boolean;
  results: MissingWordResult[];
  score: number;
  evaluationCode: 'ExactMatch' | 'PartialMatch' | 'Incorrect';
  /** How many slots owe their spelling classification to Easy typing alone
   * (they would not be spelling slips under the standard rule). */
  easyTypingForgiven: number;
} {
  const tokenIndices = new Set<number>();
  for (const token of tokens) {
    if (!Number.isInteger(token.index) || tokenIndices.has(token.index)) throw new Error('Invalid missing-word answers.');
    tokenIndices.add(token.index);
  }

  const hidden = tokens.filter(token => token.hidden);
  const hiddenIndices = new Set(hidden.map(token => token.index));
  const submitted = new Map<number, string>();
  if (!Array.isArray(answers)) throw new Error('Invalid missing-word answers.');
  for (const answer of answers) {
    if (!answer || !Number.isInteger(answer.index) || typeof answer.text !== 'string' ||
      !hiddenIndices.has(answer.index) || submitted.has(answer.index)) {
      throw new Error('Invalid missing-word answers.');
    }
    submitted.set(answer.index, answer.text);
  }
  if (submitted.size !== hidden.length) throw new Error('Invalid missing-word answers.');

  let easyTypingForgiven = 0;
  const results = hidden.map(token => {
    const text = submitted.get(token.index)!;
    const normalizedExpected = normalizeText(token.text);
    const isCorrect = normalizedExpected.length > 0
      ? normalizeText(text).length > 0 && normalizeText(text) === normalizedExpected
      : text.trim().length > 0 && text.trim() === token.text.trim();
    const standardSlip = !isCorrect && isSpellingNearMiss(token.text, text);
    const forgiven = !isCorrect && !standardSlip && options?.easyTyping === true && isEasyTypingForgiven(token.text, text);
    if (forgiven) easyTypingForgiven++;
    return { index: token.index, isCorrect, expected: token.text, spelling: standardSlip || forgiven, forgiven };
  });
  const isCorrect = results.every(result => result.isCorrect);
  // Score seam (approved 2026-12-07): each Easy-typing-forgiven blank
  // contributes one half — the same partial credit the spelling-fix path
  // pays for a corrected slip (routes.ts effectiveScore formula). The
  // counter is 0 whenever the setting is off, so untouched sessions score
  // exactly as before; standard spelling slips are NOT seam-paid (they
  // still earn their half only by retyping correctly). The adjusted score
  // is written into attempt.score by the caller, so mastery, nextReview
  // and lastScore consume it at face value; evaluationCode follows it.
  const score = results.length ? Math.round((results.filter(result => result.isCorrect).length + easyTypingForgiven / 2) / results.length * 100) : 0;
  return { isCorrect, results, score, evaluationCode: isCorrect ? 'ExactMatch' : score >= 50 ? 'PartialMatch' : 'Incorrect', easyTypingForgiven };
}
