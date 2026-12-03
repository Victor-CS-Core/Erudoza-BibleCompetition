import { Store } from '../store';
import type { Env, RequestContext } from '../types';
import { creditedWithinSpacing, lastCreditedDayAtUtc } from './store';
// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest';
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
// The worker under test runs in a Miniflare isolate on real server time, so
// the scenarios cannot be clocked from here — a spy on ./clock in the test
// process never crosses into the isolate. Instead every date and timestamp
// below derives from one base instant captured when the scenarios start, and
// "elapsed" time is manufactured by ageing the credited-day records, the very
// records the spacing guard reads. Local dates use the same Intl parts as
// training/calendar.ts.
let baseMs = 0;
let creditedDate = ''; // local date credited by the first scenario's Kiritimati session
let handledDate = ''; // local date the suppressed GMT+12 session marked handled
const fourthWindow = { from: '', to: '' }; // bounds for the fourth session's credit instant
const iso = (ms: number) => new Date(ms).toISOString();
const localDate = (ms: number, timeZone: string) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).map(part => [part.type, part.value]));
    return `${p.year}-${p.month}-${p.day}`;
};
const dayRecordId = (date: string) => `${TEST_ORG}:${TEST_USER}:${date}`;
async function ageDayCredits(atUtc: string) {
    await app.db.prepare("UPDATE Records SET data=json_set(data,'$.firstQualifiedAtUtc',?) WHERE kind='training-day'").bind(atUtc).run();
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
    baseMs = Date.now();
    creditedDate = localDate(baseMs, 'Pacific/Kiritimati');
    handledDate = localDate(baseMs, 'Etc/GMT+12');
    // Pacific/Kiritimati (UTC+14): the earliest local date on Earth.
    const first = await start('flip-a', 'Pacific/Kiritimati');
    await drill(first, 'a');
    expect(await count('training-day')).toBe(1);
    expect((await saved(first)).training).toMatchObject({ creditedLocalDate: creditedDate, newlyCreditedDay: true });
    // Moments later under Etc/GMT+12 (UTC-12): a different, earlier local
    // date. The zone flip presents a brand-new "today", but the last credit
    // is only minutes old, so the date is marked handled without crediting.
    const second = await start('flip-b', 'Etc/GMT+12');
    await drill(second, 'b');
    const secondSaved = await saved(second);
    // The date is marked handled, but no second day is credited.
    expect(secondSaved.training.creditedLocalDate).toBe(handledDate);
    expect(secondSaved.training.newlyCreditedDay).toBe(false);
    expect(await count('training-day')).toBe(1);
    // Attempt evidence still counts normally for the suppressed session.
    expect(secondSaved.attempts).toHaveLength(8);
    const week = JSON.parse((await app.db.prepare("SELECT data FROM Records WHERE kind='training-week'").first<{ data: string }>())!.data);
    expect(week.creditedDates).toEqual([creditedDate]);
}, 30000);

it('credits normally once the last credited day is at least 20 hours old, and honest daily cadence is unaffected', async () => {
    // Age the first credit to 21 hours before the base instant: the spacing
    // window has elapsed, so the date the suppressed session handled — which
    // has no day record — can now be credited under the same zone.
    await ageDayCredits(iso(baseMs - 21 * 3600_000));
    const third = await start('flip-c', 'Etc/GMT+12');
    await drill(third, 'c');
    expect((await saved(third)).training).toMatchObject({ creditedLocalDate: handledDate, newlyCreditedDay: true });
    expect(await count('training-day')).toBe(2);
    // Honest cadence in a fixed zone: age every credit past the spacing
    // window again, and replace the first day record with an equivalent
    // Kiritimati credit from three days before the base instant, so a fresh
    // Kiritimati session meets its (uncredited) local date with spacing
    // satisfied and credits it.
    await ageDayCredits(iso(baseMs - 25 * 3600_000));
    await app.db.prepare("DELETE FROM Records WHERE kind='training-day' AND id=?").bind(dayRecordId(creditedDate)).run();
    const priorDate = localDate(baseMs - 3 * 86400000, 'Pacific/Kiritimati');
    await record('training-day', dayRecordId(priorDate), { id: dayRecordId(priorDate), localDate: priorDate, timeZone: 'Pacific/Kiritimati', firstQualifiedAtUtc: iso(baseMs - 3 * 86400000), sessionId: 'seeded-prior-credit', credited: true }, null, TEST_USER);
    fourthWindow.from = iso(Date.now());
    const fourth = await start('flip-d', 'Pacific/Kiritimati');
    await drill(fourth, 'd');
    fourthWindow.to = iso(Date.now());
    expect((await saved(fourth)).training).toMatchObject({ creditedLocalDate: creditedDate, newlyCreditedDay: true });
    expect(await count('training-day')).toBe(3);
}, 30000);

it('reads recency from training-day records directly', async () => {
    const ctx: RequestContext = {
        env: { DB: app.db } as Env, store: new Store(app.db as unknown as Env['DB']), orgId: TEST_ORG,
        actor: { userId: TEST_USER, organizationId: TEST_ORG, displayName: 'Student', userName: 'student', email: null, kind: 'Student', role: 'Student', credentialVersion: 'v1' },
        path: '', request: new Request('https://erudoza.test'),
    };
    // The most recent credit is the fourth scenario's, stamped while its
    // drill ran; the aged and seeded records above are all older.
    const last = await lastCreditedDayAtUtc(ctx);
    expect(last).not.toBeNull();
    expect(last! >= fourthWindow.from && last! <= fourthWindow.to).toBe(true);
    expect(await creditedWithinSpacing(ctx, iso(Date.parse(last!) + 19 * 3600_000 + 59 * 60_000))).toBe(true);
    expect(await creditedWithinSpacing(ctx, iso(Date.parse(last!) + 20 * 3600_000))).toBe(false);
});
