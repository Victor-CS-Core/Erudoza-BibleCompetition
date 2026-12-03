import { Store } from '../store';
import type { Env, RequestContext } from '../types';
import * as clock from './clock';
import { creditedWithinSpacing, lastCreditedDayAtUtc } from './store';
// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createNativeTestApp, TEST_ORG, TEST_USER } from '../test-runtime';
let app: Awaited<ReturnType<typeof createNativeTestApp>>, cookie: string;
const season = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', pack = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
async function record(kind: string, id: string, value: unknown, seasonId: string | null = null, owner: string | null = null) { await app.db.prepare('INSERT INTO Records(kind,id,org_id,season_id,owner_id,data) VALUES(?,?,?,?,?,?)').bind(kind, id, TEST_ORG, seasonId, owner, JSON.stringify(value)).run(); }
async function request(path: string, method = 'GET', value?: unknown) { return app.fetch(path, { method, headers: { Cookie: cookie, Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) }); }
async function saved(id: string) { return JSON.parse((await app.db.prepare("SELECT data FROM Records WHERE kind='session' AND id=?").bind(id).first<{ data: string }>())!.data); }
async function count(kind: string) { return (await app.db.prepare('SELECT count(*) n FROM Records WHERE kind=?').bind(kind).first<{ n: number }>())!.n; }
async function start(clientStartId: string, timeZone: string) {
    const r = await request('/api/v1/study/sessions', 'POST', { seasonId: season, mode: 'Practice', training: { clientStartId, timeZone, step: 'Practice' } });
    expect(r.status).toBe(200);
    return (await r.json() as { id: string }).id;
}
async function drill(id: string, tag: string) {
    for (let n = 0; n < 8; n++) {
        const card = await (await request(`/api/v1/study/sessions/${id}/next`)).json() as { id: string };
        const result = await request(`/api/v1/study/sessions/${id}/attempts`, 'POST', { clientSubmissionId: `${tag}-${n}`, challengeCardId: card.id, submittedAnswer: 'incorrect', responseTimeMs: 10, hintsUsed: false });
        expect(result.status).toBe(200);
    }
}
beforeAll(async () => {
    app = await createNativeTestApp();
    await app.db.prepare("UPDATE Users SET kind='Student',role='Student' WHERE id=?").bind(TEST_USER).run();
    cookie = (await app.login()).headers.get('set-cookie')!.split(';')[0];
    await record('season', season, { id: season, name: 'Spacing', status: 'Active', organizationId: TEST_ORG });
    await record('pack', pack, { id: pack, isActive: true, licensingStatus: 'development-sample' });
    const range = { bookKey: 'GEN', startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 3 };
    await record('scope', season, { contentPackId: pack, includes: [range], excludes: [] });
    await record('assignment', 'assignment', { id: 'assignment', seasonId: season, studentUserId: TEST_USER, contentPackId: pack, type: 'PrimarySpecialist', ...range }, season, TEST_USER);
    for (let i = 1; i <= 3; i++)
        await record('source', `dddddddd-dddd-4ddd-8ddd-${String(i).padStart(12, '0')}`, { id: `dddddddd-dddd-4ddd-8ddd-${String(i).padStart(12, '0')}`, knowledgeUnitId: `dddddddd-dddd-4ddd-8ddd-${String(i).padStart(12, '0')}`, contentPackId: pack, citation: `Genesis 1:${i}`, bookKey: 'GEN', chapter: 1, verse: i, ordinal: i, canonicalText: `Synthetic verse ${i} has words for this exercise.`, isActive: true }, null, pack);
}, 30000);
afterAll(async () => await app?.runtime.dispose());

it('credits exactly one day when two qualifying sessions land minutes apart under opposite zones', async () => {
    const mock = vi.spyOn(clock, 'trainingNow').mockReturnValue('2026-09-14T12:00:00.000Z');
    try {
        // Pacific/Kiritimati (UTC+14): local date 2026-09-15.
        const first = await start('flip-a', 'Pacific/Kiritimati');
        await drill(first, 'a');
        expect(await count('training-day')).toBe(1);
        expect((await saved(first)).training).toMatchObject({ creditedLocalDate: '2026-09-15', newlyCreditedDay: true });
        // Ten minutes later under Etc/GMT+12 (UTC-12): local date 2026-09-14.
        mock.mockReturnValue('2026-09-14T12:10:00.000Z');
        const second = await start('flip-b', 'Etc/GMT+12');
        await drill(second, 'b');
        const secondSaved = await saved(second);
        // The date is marked handled, but no second day is credited.
        expect(secondSaved.training.creditedLocalDate).toBe('2026-09-14');
        expect(secondSaved.training.newlyCreditedDay).toBe(false);
        expect(await count('training-day')).toBe(1);
        // Attempt evidence still counts normally for the suppressed session.
        expect(secondSaved.attempts).toHaveLength(8);
        const week = JSON.parse((await app.db.prepare("SELECT data FROM Records WHERE kind='training-week'").first<{ data: string }>())!.data);
        expect(week.creditedDates).toEqual(['2026-09-15']);
    } finally { mock.mockRestore(); }
}, 30000);

it('credits normally once the last credited day is at least 20 hours old, and honest daily cadence is unaffected', async () => {
    const mock = vi.spyOn(clock, 'trainingNow').mockReturnValue('2026-09-15T08:10:00.000Z');
    try {
        // 20h10m after the first credit (2026-09-14T12:00Z); local date under
        // Etc/GMT+12 is 2026-09-14 — the date the suppressed session handled
        // but never wrote a day record for.
        const third = await start('flip-c', 'Etc/GMT+12');
        await drill(third, 'c');
        expect((await saved(third)).training).toMatchObject({ creditedLocalDate: '2026-09-14', newlyCreditedDay: true });
        expect(await count('training-day')).toBe(2);
        // Honest next-day cadence: >24h later in a fixed zone credits again.
        mock.mockReturnValue('2026-09-16T12:00:00.000Z');
        const fourth = await start('flip-d', 'UTC');
        await drill(fourth, 'd');
        expect((await saved(fourth)).training).toMatchObject({ creditedLocalDate: '2026-09-16', newlyCreditedDay: true });
        expect(await count('training-day')).toBe(3);
    } finally { mock.mockRestore(); }
}, 30000);

it('reads recency from training-day records directly', async () => {
    const ctx: RequestContext = {
        env: { DB: app.db } as Env, store: new Store(app.db as unknown as Env['DB']), orgId: TEST_ORG,
        actor: { userId: TEST_USER, organizationId: TEST_ORG, displayName: 'Student', userName: 'student', email: null, kind: 'Student', role: 'Student', credentialVersion: 'v1' },
        path: '', request: new Request('https://erudoza.test'),
    };
    // Most recent credit in the scenarios above first qualified at 2026-09-16T12:00Z.
    expect(await lastCreditedDayAtUtc(ctx)).toBe('2026-09-16T12:00:00.000Z');
    expect(await creditedWithinSpacing(ctx, '2026-09-17T07:59:00.000Z')).toBe(true);
    expect(await creditedWithinSpacing(ctx, '2026-09-17T08:00:00.000Z')).toBe(false);
});
