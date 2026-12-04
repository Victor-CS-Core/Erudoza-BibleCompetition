// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createNativeTestApp, TEST_ORG } from '../test-runtime';
import { Store } from '../store';
import type { D1Database } from '@cloudflare/workers-types';
import { classifyCoachInsight, type CoachInsightInputs } from './engagement';

// ---------- Pure classification fixtures: one student per rule + conflicts ----------
const DAY = 86400000;
const NOW = Date.parse('2026-06-15T12:00:00Z');
const base: CoachInsightInputs = {
  attemptCount: 5,
  reviewDueCount: 0,
  oldestDueAgeDays: null,
  bestStreak: 0,
  lastPracticeAtUtc: new Date(NOW - DAY).toISOString(),
  eligibleVerseCount: 10,
  masteredCount: 8,
  seasonStartDate: '2026-01-01',
  seasonTargetDate: '2026-12-31',
  nowMs: NOW,
};
const classify = (patch: Partial<CoachInsightInputs>) => classifyCoachInsight({ ...base, ...patch });

it('Rule 5: a practicing, mostly-mastered, up-to-date student is Ready', () => {
  expect(classify({})).toMatchObject({ status: 'ready', reason: null });
});
it('Rule 1: no counted attempt this season is Not started → Needs help', () => {
  expect(classify({ attemptCount: 0 })).toMatchObject({ status: 'needs-help', reason: 'not-started' });
});
it('Rule 2: review due with the oldest item ≥3 days past due is Review overdue → Needs help', () => {
  expect(classify({ reviewDueCount: 2, oldestDueAgeDays: 3 })).toMatchObject({ status: 'needs-help', reason: 'review-overdue' });
  // Due but not yet 3 days old does not fire Rule 2 (and blocks Ready).
  expect(classify({ reviewDueCount: 1, oldestDueAgeDays: 2 })).toMatchObject({ status: 'on-track' });
});
it('Rule 3: best streak ≥3 with no counted practice in the last 4 days is Fading → Needs help', () => {
  expect(classify({ bestStreak: 5, lastPracticeAtUtc: new Date(NOW - 5 * DAY).toISOString() })).toMatchObject({ status: 'needs-help', reason: 'fading' });
  expect(classify({ bestStreak: 2, lastPracticeAtUtc: new Date(NOW - 5 * DAY).toISOString() })).not.toMatchObject({ reason: 'fading' });
});
it('Rule 4: mastery <50% past the season midpoint is Behind → Needs help', () => {
  expect(classify({ masteredCount: 4, seasonStartDate: '2026-01-01', seasonTargetDate: '2026-06-01' })).toMatchObject({ status: 'needs-help', reason: 'behind' });
});
it('conflict: Not started beats would-be Fading', () => {
  expect(classify({ attemptCount: 0, bestStreak: 9, lastPracticeAtUtc: null })).toMatchObject({ status: 'needs-help', reason: 'not-started' });
});
it('conflict: Review overdue beats Behind', () => {
  expect(classify({ reviewDueCount: 1, oldestDueAgeDays: 6, masteredCount: 1, seasonStartDate: '2026-01-01', seasonTargetDate: '2026-06-01' })).toMatchObject({ status: 'needs-help', reason: 'review-overdue' });
});
it('mastery 40% before mid-season is On track — not Needs help, not Ready', () => {
  expect(classify({ masteredCount: 4 })).toMatchObject({ status: 'on-track', reason: null });
});
it('Rule 4 never fires when startDate or targetCompetitionDate is null', () => {
  expect(classify({ masteredCount: 1, seasonStartDate: null })).toMatchObject({ status: 'on-track' });
  expect(classify({ masteredCount: 1, seasonTargetDate: null })).toMatchObject({ status: 'on-track' });
});
it('counted attempts but 0 eligible verses → On track, never Ready, carries the no-scope note', () => {
  const result = classify({ eligibleVerseCount: 0, masteredCount: 0 });
  expect(result.status).toBe('on-track');
  expect(result.noScopeNote).toBeTruthy();
});

// ---------- Endpoint integration: real roster, real records ----------
let app: Awaited<ReturnType<typeof createNativeTestApp>>, cookie: string;
beforeAll(async () => { app = await createNativeTestApp(); cookie = (await app.login()).headers.get('set-cookie')!.split(';')[0]; }, 30000);
afterAll(async () => { await app?.runtime.dispose(); });
const call = (path: string, method = 'GET', data?: unknown, auth = cookie) => path === '/content-packs/import' ? app.importFixture(data, auth) : app.fetch(`/api/v1/organizations/${TEST_ORG}${path}`, { method, headers: { ...(auth ? { Cookie: auth } : {}), Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
const dan = (a: number, b: number) => ({ bookKey: 'DAN', startChapter: 1, startVerse: a, endChapter: 1, endVerse: b });
const isoDaysAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const dateDaysAgo = (days: number) => isoDaysAgo(days).slice(0, 10);
const dateDaysAhead = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

type InsightRow = { studentId: string; status: string; reason: string | null; attemptCount: number; eligibleVerseCount: number; masteredCount: number; reviewDueCount: number; oldestDueAgeDays: number | null; noScopeNote: string | null; streak: number; lastActiveAtUtc: string | null };

it('classifies a real roster end to end (not started / ready / zero-eligible)', async () => {
  const store = new Store(app.db as unknown as D1Database);
  const pack = await (await call('/content-packs/import', 'POST', { packKey: 'insights', version: 1, locale: 'en', sourceType: 'Scripture', documents: [{ name: 'Daniel', units: [1, 2, 3].map(n => ({ citation: `Daniel 1:${n}`, bookKey: 'DAN', chapter: 1, verse: n, ordinal: n, text: `Canonical Daniel verse ${n} for coach insights.` })) }] })).json() as { id: string };
  const season = await (await call('/seasons', 'POST', { name: 'insights', yearLabel: '2026', ruleProfileKey: 'PBE_STYLE_V1', startDate: dateDaysAgo(40), targetCompetitionDate: dateDaysAhead(40) })).json() as { id: string };
  expect((await call(`/seasons/${season.id}/scope`, 'POST', { contentPackId: pack.id, includes: [dan(1, 3)], excludes: [] })).status).toBe(204);
  const sources = await (await call(`/content-packs/${pack.id}/source-units`)).json() as { id: string; verse: number }[];
  const byVerse = (v: number) => sources.find(s => s.verse === v)!;
  const mk = async (name: string) => (await (await call('/students', 'POST', { userName: name, displayName: name, password: 'Testing!123' })).json()) as { userId: string };
  const assign = async (studentUserId: string, type: string) => expect((await call(`/seasons/${season.id}/assignments`, 'POST', { studentUserId, contentPackId: pack.id, type, range: dan(1, 3) })).status).toBe(200);
  const attempt = (studentUserId: string, key: string, legacy = 0) => store.insert('attempt', `insights-${key}`, TEST_ORG, { isLegacyDuplicate: legacy }, { seasonId: season.id, ownerId: studentUserId });
  const mastery = (studentUserId: string, verse: number, key: string, due: string) => store.insert('mastery', `insights-${key}`, TEST_ORG, { studentUserId, sourceUnitId: byVerse(verse).id, knowledgeUnitId: byVerse(verse).id, level: 'Mastered', algorithmVersion: 'v2-skill-evidence', exactWording: 95, reference: 90, recognition: 90, reviewDueAt: due }, { seasonId: season.id, ownerId: studentUserId });
  const pref = (studentUserId: string, atUtc: string) => store.insert('training-preferences', `${TEST_ORG}:${studentUserId}`, TEST_ORG, { id: `${TEST_ORG}:${studentUserId}`, timeZone: 'UTC', timeZoneSource: 'default', lastEventAtUtc: atUtc, qualifyingWeekStarts: [], weeklyTarget: 3 });

  const notStarted = await mk('insights-not-started'); await assign(notStarted.userId, 'RequiredCoverage');
  const ready = await mk('insights-ready'); await assign(ready.userId, 'RequiredCoverage');
  await attempt(ready.userId, 'ready-1'); await attempt(ready.userId, 'ready-legacy', 1); // legacy duplicate must NOT count extra, and the real one must count
  await mastery(ready.userId, 1, 'ready-1', dateDaysAhead(7)); await mastery(ready.userId, 2, 'ready-2', dateDaysAhead(7));
  await pref(ready.userId, isoDaysAgo(0));
  const noScope = await mk('insights-no-scope'); await assign(noScope.userId, 'OptionalReview');
  await attempt(noScope.userId, 'noscope-1');

  expect((await call(`/seasons/${season.id}/activate`, 'POST')).status).toBe(200);
  const response = await call('/coach-insights');
  expect(response.status).toBe(200);
  const rows = await response.json() as InsightRow[];
  const row = (id: string) => rows.find(r => r.studentId === id)!;
  expect(row(notStarted.userId)).toMatchObject({ status: 'needs-help', reason: 'not-started', attemptCount: 0 });
  expect(row(ready.userId)).toMatchObject({ status: 'ready', reason: null, attemptCount: 1, eligibleVerseCount: 3, masteredCount: 2, reviewDueCount: 0 });
  expect(row(noScope.userId).status).toBe('on-track');
  expect(row(noScope.userId).eligibleVerseCount).toBe(0);
  expect(row(noScope.userId).noScopeNote).toBeTruthy();
  // Default ordering: Needs help first.
  expect(rows[0].status).toBe('needs-help');
});

it('forbids students from reading coach insights', async () => {
  const login = await app.fetch('/api/v1/auth/login', { method: 'POST', headers: { Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'insights-ready', password: 'Testing!123' }) });
  const studentCookie = login.headers.get('set-cookie')!.split(';')[0];
  expect((await call('/coach-insights', 'GET', undefined, studentCookie)).status).toBe(403);
});
