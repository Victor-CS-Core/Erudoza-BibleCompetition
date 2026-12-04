// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createNativeTestApp, TEST_ORG, TEST_USER } from '../test-runtime';
let app: Awaited<ReturnType<typeof createNativeTestApp>>;
let cookie: string;
const season = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const pbeSessionId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
beforeAll(async () => {
  app = await createNativeTestApp();
  await app.db.prepare("UPDATE Users SET kind='Student',role='Student' WHERE id=?").bind(TEST_USER).run();
  cookie = (await app.login()).headers.get('set-cookie')!.split(';')[0];
  await app.db.prepare('INSERT INTO Records(kind,id,org_id,season_id,owner_id,data) VALUES(?,?,?,?,?,?)')
    .bind('season', season, TEST_ORG, null, null, JSON.stringify({ id: season, name: 'Body cap', status: 'Active', organizationId: TEST_ORG })).run();
  // An existing PBE session owned by the caller: the fixture the plan requires,
  // because a nonexistent or Memory session id would fall through to the
  // capped Memory read and return 413 even without the fix.
  await app.db.prepare('INSERT INTO Records(kind,id,org_id,season_id,owner_id,data) VALUES(?,?,?,?,?,?)')
    .bind('pbe-session', pbeSessionId, TEST_ORG, season, TEST_USER, JSON.stringify({ id: pbeSessionId, format: 'Pbe', studentUserId: TEST_USER, seasonId: season, mode: 'Practice', status: 'Active', cards: [], attempts: [] })).run();
}, 30000);
afterAll(async () => { await app?.runtime.dispose(); });

it('rejects a >1 MiB body on the PBE session-action route with 413 before any session handling', async () => {
  const big = JSON.stringify({ clientSubmissionId: 'big-body', challengeCardId: 'card', hintsUsed: false, answers: [], padding: 'x'.repeat(1_100_000) });
  expect(big.length).toBeGreaterThan(1_048_576);
  const response = await app.fetch(`/api/v1/study/sessions/${pbeSessionId}/attempts`, { method: 'POST', headers: { Cookie: cookie, Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, body: big });
  expect(response.status).toBe(413);
  const source = await app.fetch(`/api/v1/study/sessions/${pbeSessionId}/source`, { method: 'POST', headers: { Cookie: cookie, Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, body: big });
  expect(source.status).toBe(413);
});

it('does not 413 a small body on the same route (the cap is size-based, not route-based)', async () => {
  const small = JSON.stringify({ clientSubmissionId: 'small-body', challengeCardId: 'card', hintsUsed: false, answers: [] });
  const response = await app.fetch(`/api/v1/study/sessions/${pbeSessionId}/attempts`, { method: 'POST', headers: { Cookie: cookie, Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, body: small });
  expect(response.status).not.toBe(413);
});
