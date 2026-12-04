// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createNativeTestApp, TEST_ORG, TEST_USER } from '../test-runtime';
import type { Session } from './routes';
let app: Awaited<ReturnType<typeof createNativeTestApp>>;
let cookie: string;
const season = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', pack = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const sourceIds = [1, 2, 3].map(n => `dddddddd-dddd-4ddd-8ddd-${String(n).padStart(12, '0')}`);
const scriptureUrl = `/api/v1/study/seasons/${season}/scripture`;
async function record(kind: string, id: string, value: unknown, seasonId: string | null = null, owner: string | null = null) {
  await app.db.prepare('INSERT INTO Records(kind,id,org_id,season_id,owner_id,data) VALUES(?,?,?,?,?,?)').bind(kind, id, TEST_ORG, seasonId, owner, JSON.stringify(value)).run();
}
async function request(path: string, method = 'GET', value?: unknown) {
  return app.fetch(path, { method, headers: { Cookie: cookie, Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
}
async function savedSession(sessionId: string): Promise<Session> {
  const row = await app.db.prepare("SELECT data FROM Records WHERE kind='session' AND id=?").bind(sessionId).first<{ data: string }>();
  return JSON.parse(row!.data) as Session;
}
async function startSession(mode: string): Promise<string> {
  const started = await (await request('/api/v1/study/sessions', 'POST', { seasonId: season, mode })).json() as { id: string };
  return started.id;
}
async function drawCard(sessionId: string): Promise<string> {
  const card = await (await request(`/api/v1/study/sessions/${sessionId}/next`)).json() as { id: string };
  return card.id;
}
async function submitAnswer(sessionId: string, cardId: string, submissionId: string) {
  const saved = await savedSession(sessionId);
  const card = saved.cards.find(c => c.id === cardId)!;
  return request(`/api/v1/study/sessions/${sessionId}/attempts`, 'POST', { clientSubmissionId: submissionId, challengeCardId: cardId, submittedAnswer: card.answerKey.canonicalAnswer, responseTimeMs: 30, hintsUsed: false });
}
beforeAll(async () => {
  app = await createNativeTestApp();
  await app.db.prepare("UPDATE Users SET kind='Student',role='Student' WHERE id=?").bind(TEST_USER).run();
  cookie = (await app.login()).headers.get('set-cookie')!.split(';')[0];
  await record('season', season, { id: season, name: 'Synthetic stamp study', status: 'Active', organizationId: TEST_ORG });
  await record('pack', pack, { id: pack, isActive: true, licensingStatus: 'development-sample' });
  const range = { bookKey: 'GEN', startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 3 };
  await record('scope', season, { contentPackId: pack, includes: [range], excludes: [] });
  await record('assignment', 'assignment', { id: 'assignment', seasonId: season, studentUserId: TEST_USER, contentPackId: pack, type: 'PrimarySpecialist', ...range }, season, TEST_USER);
  await record('membership', `${season}:${TEST_USER}`, { id: `${season}:${TEST_USER}`, seasonId: season, userId: TEST_USER, studentUserId: TEST_USER, difficulty: 'Foundation' }, season, TEST_USER);
  for (const [i, id] of sourceIds.entries()) await record('source', id, { id, knowledgeUnitId: id, contentPackId: pack, citation: `Genesis 1:${i + 1}`, bookKey: 'GEN', chapter: 1, verse: i + 1, ordinal: i + 1, canonicalText: `Synthetic verse ${i + 1} has words for this exercise.`, isActive: true }, null, pack);
}, 30000);
afterAll(async () => { await app?.runtime.dispose(); });

it('(a) scores a submit as hinted after a mid-session scripture fetch, even with hintsUsed=false', async () => {
  const sessionId = await startSession('Practice');
  const cardId = await drawCard(sessionId);
  expect((await request(scriptureUrl)).status).toBe(200);
  const saved = await savedSession(sessionId);
  expect(saved.assistedAtMs).not.toBeNull();
  const response = await submitAnswer(sessionId, cardId, 'stamp-a');
  expect(response.status).toBe(200);
  const after = await savedSession(sessionId);
  expect(after.attempts).toHaveLength(1);
  expect(after.attempts[0].hintsUsed).toBe(true);
});

it('(b) stamps cards drawn after the read: a new card via next() is also scored as hinted', async () => {
  const sessionId = await startSession('Practice');
  const firstCard = await drawCard(sessionId);
  expect((await request(scriptureUrl)).status).toBe(200);
  expect((await submitAnswer(sessionId, firstCard, 'stamp-b1')).status).toBe(200);
  const secondCard = await drawCard(sessionId);
  const saved = await savedSession(sessionId);
  expect(saved.cards.find(c => c.id === secondCard)!.assistedAtMs).not.toBeNull();
  expect((await submitAnswer(sessionId, secondCard, 'stamp-b2')).status).toBe(200);
  const after = await savedSession(sessionId);
  expect(after.attempts.map(a => a.hintsUsed)).toEqual([true, true]);
});

it('(c) rejects a Simulation submit after a mid-session scripture fetch', async () => {
  const sessionId = await startSession('Simulation');
  const cardId = await drawCard(sessionId);
  expect((await request(scriptureUrl)).status).toBe(200);
  const response = await submitAnswer(sessionId, cardId, 'stamp-c');
  expect(response.status).toBe(400);
  const saved = await savedSession(sessionId);
  expect(saved.attempts).toHaveLength(0);
});

it('(d) sequential fetch-then-submit is hinted; a concurrent fetch and submit error neither request', async () => {
  const sequentialId = await startSession('Practice');
  const sequentialCard = await drawCard(sequentialId);
  await request(scriptureUrl);
  expect((await submitAnswer(sequentialId, sequentialCard, 'stamp-d1')).status).toBe(200);
  expect((await savedSession(sequentialId)).attempts[0].hintsUsed).toBe(true);
  // Concurrent case: assert no-error only — the scoring outcome is legitimately racy.
  const concurrentId = await startSession('Practice');
  const concurrentCard = await drawCard(concurrentId);
  const saved = await savedSession(concurrentId);
  const card = saved.cards.find(c => c.id === concurrentCard)!;
  const [fetchResponse, submitResponse] = await Promise.all([
    request(scriptureUrl),
    request(`/api/v1/study/sessions/${concurrentId}/attempts`, 'POST', { clientSubmissionId: 'stamp-d2', challengeCardId: concurrentCard, submittedAnswer: card.answerKey.canonicalAnswer, responseTimeMs: 30, hintsUsed: false }),
  ]);
  expect(fetchResponse.status).toBe(200);
  expect(submitResponse.status).toBeLessThan(500);
});

it('(e) leaves unaided credit unchanged when the passage was never read', async () => {
  const sessionId = await startSession('Practice');
  const cardId = await drawCard(sessionId);
  expect((await submitAnswer(sessionId, cardId, 'stamp-e')).status).toBe(200);
  const saved = await savedSession(sessionId);
  expect(saved.assistedAtMs ?? null).toBeNull();
  expect(saved.attempts[0].hintsUsed).toBe(false);
});

it('(f) never stamps PBE sessions from the Memory scripture endpoint', async () => {
  const pbeSessionId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  await record('pbe-session', pbeSessionId, { id: pbeSessionId, seasonId: season, studentUserId: TEST_USER, status: 'Active', cards: [] }, season, TEST_USER);
  expect((await request(scriptureUrl)).status).toBe(200);
  const row = await app.db.prepare("SELECT data FROM Records WHERE kind='pbe-session' AND id=?").bind(pbeSessionId).first<{ data: string }>();
  expect(JSON.parse(row!.data).assistedAtMs).toBeUndefined();
});
