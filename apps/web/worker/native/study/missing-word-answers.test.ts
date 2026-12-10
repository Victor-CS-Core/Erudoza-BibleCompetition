import { describe, expect, it } from 'vitest';
import { evaluateMissingWordAnswers, isQwertyAdjacentSubstitution, isSpellingNearMiss } from './missing-word-answers';

describe('spelling flag (twin of wordDiff.ts isSpellingPair)', () => {
  const slot = (expected: string, submitted: string) =>
    evaluateMissingWordAnswers([{ index: 0, text: expected, hidden: true }], [{ index: 0, text: submitted }]).results[0];

  it('flags a one-letter slip and a transposition without changing the verdict or score', () => {
    // Mirrors wordDiff.test.ts: 'baptized'/'baptised' and 'receive'/'recieve'.
    expect(slot('baptized', 'baptised')).toEqual({ index: 0, isCorrect: false, expected: 'baptized', spelling: true, forgiven: false });
    expect(slot('receive', 'recieve').spelling).toBe(true);
    const graded = evaluateMissingWordAnswers([{ index: 0, text: 'baptized', hidden: true }], [{ index: 0, text: 'baptised' }]);
    expect(graded).toMatchObject({ isCorrect: false, score: 0, evaluationCode: 'Incorrect' });
  });

  it('does not flag a genuinely different word (mirrors wordDiff.test.ts)', () => {
    expect(slot('walked', 'went').spelling).toBe(false);
    expect(slot('river', 'mountain').spelling).toBe(false);
    expect(isSpellingNearMiss('walked', 'went')).toBe(false);
    expect(isSpellingNearMiss('river', 'mountain')).toBe(false);
  });

  it('never flags correct slots or empty submissions', () => {
    expect(slot('baptized', 'Baptized,').spelling).toBe(false);
    expect(slot('baptized', '').spelling).toBe(false);
    expect(slot('baptized', '   ').spelling).toBe(false);
  });

  it('respects the exact distance boundaries of the client rule', () => {
    // <= 5 letters: distance 1 passes, distance 2 fails.
    expect(isSpellingNearMiss('faith', 'fait')).toBe(true);
    expect(isSpellingNearMiss('faith', 'fath')).toBe(true);
    expect(isSpellingNearMiss('faith', 'foth')).toBe(false);
    // Longer words: distance 2 passes, distance 3 fails.
    expect(isSpellingNearMiss('baptized', 'baptisd')).toBe(true);
    expect(isSpellingNearMiss('baptized', 'bptisd')).toBe(false);
    // Distance must also be <= a third of the longer word: 6 letters, distance 2 ok; 5 letters distance 2 already over the <=5 cap.
    expect(isSpellingNearMiss('spirit', 'sprit')).toBe(true);
    // Words under 3 letters are never spelling pairs, however close.
    expect(isSpellingNearMiss('in', 'im')).toBe(false);
    expect(isSpellingNearMiss('go', 'goo')).toBe(false);
    // Identical after normalization is not a near-miss.
    expect(isSpellingNearMiss('Word,', 'word')).toBe(false);
  });
});

describe('evaluateMissingWordAnswers', () => {
  it('does not move words across an empty blank', () => {
    const tokens = [{ index: 2, text: 'in', hidden: true }, { index: 3, text: 'the', hidden: true }];
    expect(evaluateMissingWordAnswers(tokens, [{ index: 2, text: 'in the' }, { index: 3, text: '' }]).isCorrect).toBe(false);
  });

  it('keeps an empty middle slot and rejects swapped distinct words', () => {
    const tokens = [
      { index: 2, text: 'alpha', hidden: true },
      { index: 3, text: 'beta', hidden: true },
      { index: 4, text: 'gamma', hidden: true },
    ];
    expect(evaluateMissingWordAnswers(tokens, [
      { index: 2, text: 'alpha' }, { index: 3, text: '' }, { index: 4, text: 'beta gamma' },
    ]).results).toEqual([
      { index: 2, isCorrect: true, expected: 'alpha', spelling: false, forgiven: false },
      { index: 3, isCorrect: false, expected: 'beta', spelling: false, forgiven: false },
      { index: 4, isCorrect: false, expected: 'gamma', spelling: false, forgiven: false },
    ]);
    expect(evaluateMissingWordAnswers(tokens, [
      { index: 2, text: 'beta' }, { index: 3, text: 'alpha' }, { index: 4, text: 'gamma' },
    ]).isCorrect).toBe(false);
  });

  it('compares repeated slots separately in saved token order', () => {
    const tokens = [
      { index: 8, text: 'again', hidden: true },
      { index: 4, text: 'then', hidden: true },
      { index: 9, text: 'again', hidden: true },
    ];
    expect(evaluateMissingWordAnswers(tokens, [
      { index: 9, text: 'again' }, { index: 8, text: 'again' }, { index: 4, text: 'again' },
    ])).toEqual({
      isCorrect: false,
      score: 67,
      evaluationCode: 'PartialMatch',
      easyTypingForgiven: 0,
      results: [
        { index: 8, isCorrect: true, expected: 'again', spelling: false, forgiven: false },
        { index: 4, isCorrect: false, expected: 'then', spelling: false, forgiven: false },
        { index: 9, isCorrect: true, expected: 'again', spelling: false, forgiven: false },
      ],
    });
  });

  it.each([
    ['duplicate', [{ index: 2, text: 'in' }, { index: 2, text: 'the' }]],
    ['unknown', [{ index: 2, text: 'in' }, { index: 99, text: 'the' }]],
    ['visible', [{ index: 1, text: 'shown' }, { index: 2, text: 'in' }, { index: 3, text: 'the' }]],
    ['missing', [{ index: 2, text: 'in' }]],
    ['non-integer', [{ index: 2.5, text: 'in' }, { index: 3, text: 'the' }]],
    ['non-string', [{ index: 2, text: 1 }, { index: 3, text: 'the' }]],
  ])('rejects %s slot shapes', (_label, answers) => {
    const tokens = [
      { index: 1, text: 'shown', hidden: false },
      { index: 2, text: 'in', hidden: true },
      { index: 3, text: 'the', hidden: true },
    ];
    expect(() => evaluateMissingWordAnswers(tokens, answers as never)).toThrow('Invalid missing-word answers.');
  });

  it('uses existing normalization per slot while preserving hyphens and embedded whitespace', () => {
    const tokens = [
      { index: 2, text: '“Word,”', hidden: true },
      { index: 3, text: 'well-being', hidden: true },
      { index: 4, text: 'two\twords', hidden: true },
    ];
    expect(evaluateMissingWordAnswers(tokens, [
      { index: 2, text: ' word ' },
      { index: 3, text: 'WELL-BEING' },
      { index: 4, text: ' two   words ' },
    ]).isCorrect).toBe(true);
    expect(evaluateMissingWordAnswers(tokens, [
      { index: 2, text: 'word' },
      { index: 3, text: 'well being' },
      { index: 4, text: 'two words' },
    ]).isCorrect).toBe(false);
  });

  it('removes apostrophes and commas without treating commas as separators', () => {
    const tokens = [
      { index: 2, text: "king's", hidden: true },
      { index: 3, text: 'one,two', hidden: true },
    ];
    expect(evaluateMissingWordAnswers(tokens, [
      { index: 2, text: 'KINGS' }, { index: 3, text: 'onetwo' },
    ]).isCorrect).toBe(true);
    expect(evaluateMissingWordAnswers(tokens, [
      { index: 2, text: 'kings' }, { index: 3, text: 'one, two' },
    ]).isCorrect).toBe(false);
  });

  it('requires nonempty original text when a punctuation-only source normalizes empty', () => {
    const tokens = [{ index: 7, text: '“”', hidden: true }];
    expect(evaluateMissingWordAnswers(tokens, [{ index: 7, text: '' }]).isCorrect).toBe(false);
    expect(evaluateMissingWordAnswers(tokens, [{ index: 7, text: '  “ ”  ' }])).toEqual({
      isCorrect: false,
      score: 0,
      evaluationCode: 'Incorrect',
      easyTypingForgiven: 0,
      results: [{ index: 7, isCorrect: false, expected: '“”', spelling: false, forgiven: false }],
    });
    expect(evaluateMissingWordAnswers(tokens, [{ index: 7, text: '“”' }]).isCorrect).toBe(true);
  });
});

describe('KRONO-4 Task 8: Easy typing widens the slip class + score seam (approved 2026-12-07)', () => {
  const one = (expected: string, submitted: string, easyTyping?: boolean) =>
    evaluateMissingWordAnswers([{ index: 0, text: expected, hidden: true }], [{ index: 0, text: submitted }], easyTyping === undefined ? undefined : { easyTyping });

  it('forgives a distance-1 slip on a 2-letter word only with the setting on', () => {
    // 'in' -> 'im': too short for today's spelling class (needs 3 letters).
    expect(one('in', 'im').results[0]).toMatchObject({ isCorrect: false, spelling: false });
    const on = one('in', 'im', true);
    expect(on.results[0]).toMatchObject({ isCorrect: false, spelling: true });
    expect(on.easyTypingForgiven).toBe(1);
    // The approved seam: a forgiven slip earns HALF the blank at first
    // grading — never full credit (isCorrect stays false).
    expect(on.score).toBe(50);
    expect(on.evaluationCode).toBe('PartialMatch');
    expect(one('in', 'im').score).toBe(0); // setting off: no credit, as today
  });

  it('KRONO-97: the per-result forgiven flag is true exactly for seam-forgiven blanks', () => {
    // Seam-forgiven (Easy typing widened class only): flag true.
    expect(one('in', 'im', true).results[0]).toMatchObject({ spelling: true, forgiven: true });
    expect(one('the', 'te', true).results[0]).toMatchObject({ spelling: true, forgiven: true }); // deletion down to 2 letters
    // Standard slip: spelling true but NOT seam-forgiven, setting on or off.
    expect(one('baptized', 'baptised', true).results[0]).toMatchObject({ spelling: true, forgiven: false });
    expect(one('baptized', 'baptised').results[0]).toMatchObject({ spelling: true, forgiven: false });
    // Correct and plain-wrong blanks are never forgiven.
    expect(one('grace', 'grace', true).results[0]).toMatchObject({ isCorrect: true, forgiven: false });
    expect(one('grace', 'peace', true).results[0]).toMatchObject({ spelling: false, forgiven: false });
    // Setting off: the widened class does not exist, so no flag.
    expect(one('in', 'im').results[0]).toMatchObject({ spelling: false, forgiven: false });
  });

  it('forgives a QWERTY-adjacent substitution and counts it once', () => {
    // 'go' -> 'gp': o and p are neighbours on the top row. On a word this
    // short, today's class cannot forgive it (needs 3 letters), so the
    // count belongs to Easy typing alone.
    const on = one('go', 'gp', true);
    expect(on.results[0].spelling).toBe(true);
    expect(on.easyTypingForgiven).toBe(1);
    expect(on.score).toBe(50); // seam: half the blank at first grading
    expect(one('go', 'gp').results[0].spelling).toBe(false);
    expect(isQwertyAdjacentSubstitution('go', 'gp')).toBe(true);
    expect(isQwertyAdjacentSubstitution('grace', 'gtace')).toBe(true);
    expect(isQwertyAdjacentSubstitution('grace', 'grace')).toBe(false);
  });

  it('does not forgive distance-2 slips, wrong words, or standard slips twice', () => {
    expect(one('grace', 'grape', true).results[0].spelling).toBe(true); // distance 1 sub c->p? no: grace->grape is c->p, distance 1 — forgiven
    expect(one('grace', 'grasp', true).results[0].spelling).toBe(false); // distance 2
    expect(one('grace', 'peace', true).results[0].spelling).toBe(false);
    // A slip already in today's class is not counted as easy-typing-forgiven.
    const standard = one('baptized', 'baptised', true);
    expect(standard.results[0].spelling).toBe(true);
    expect(standard.easyTypingForgiven).toBe(0);
    // The seam pays only the widened (forgiven) class: a standard spelling
    // slip still earns its half ONLY by retyping correctly, as today.
    expect(standard.score).toBe(0);
  });

  it('seam math: forgiven blanks contribute one half each, never full credit', () => {
    const two = evaluateMissingWordAnswers(
      [{ index: 0, text: 'the', hidden: true }, { index: 1, text: 'in', hidden: true }],
      [{ index: 0, text: 'the' }, { index: 1, text: 'im' }],
      { easyTyping: true },
    );
    expect(two.score).toBe(75); // (1 + 1/2) / 2
    expect(two.isCorrect).toBe(false);
    const off = evaluateMissingWordAnswers(
      [{ index: 0, text: 'the', hidden: true }, { index: 1, text: 'in', hidden: true }],
      [{ index: 0, text: 'the' }, { index: 1, text: 'im' }],
    );
    expect(off.score).toBe(50); // seam off: one of two right, nothing more
  });
});
