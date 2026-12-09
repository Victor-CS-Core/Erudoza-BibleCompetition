import { describe, expect, it } from 'vitest';
import { byWeakFirst, reviewClassOf } from './review-order';

describe('KRONO-4 Task 6: weak-first classes', () => {
  it('classes by persisted lastScore; missing is unclassed (class 3)', () => {
    expect(reviewClassOf(0)).toBe(1);
    expect(reviewClassOf(49)).toBe(1);
    expect(reviewClassOf(50)).toBe(2);
    expect(reviewClassOf(99)).toBe(2);
    expect(reviewClassOf(100)).toBe(3);
    expect(reviewClassOf(undefined)).toBe(3);
  });
  it('orders weak, then near-miss, then graduated/unclassed; due date inside a class', () => {
    const rows = [
      { knowledgeUnitId: 'grad', reviewDueAt: '2026-01-01T00:00:00Z', lastScore: 100 },
      { knowledgeUnitId: 'weak-late', reviewDueAt: '2026-01-03T00:00:00Z', lastScore: 20 },
      { knowledgeUnitId: 'unclassed', reviewDueAt: '2026-01-02T00:00:00Z' },
      { knowledgeUnitId: 'near', reviewDueAt: '2026-01-04T00:00:00Z', lastScore: 75 },
      { knowledgeUnitId: 'weak-early', reviewDueAt: '2026-01-01T12:00:00Z', lastScore: 10 },
    ];
    expect([...rows].sort(byWeakFirst).map(r => r.knowledgeUnitId)).toEqual(['weak-early', 'weak-late', 'near', 'grad', 'unclassed']);
  });
});
