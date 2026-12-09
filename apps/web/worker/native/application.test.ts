// @vitest-environment node
import { pbkdf2Sync } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createNativeTestApp, TEST_ORG } from './test-runtime';
import { atomic } from './application/model';
import { Store } from './store';
import type { RequestContext } from './types';
import type { D1Database } from '@cloudflare/workers-types';
let app: Awaited<ReturnType<typeof createNativeTestApp>>, cookie: string;
beforeAll(async () => { app = await createNativeTestApp(); cookie = (await app.login()).headers.get('set-cookie')!.split(';')[0]; }, 30000);
afterAll(async () => { await app?.runtime.dispose(); });
const call = (path: string, method = 'GET', data?: unknown, auth = cookie) => path === '/content-packs/import' ? app.importFixture(data, auth) : app.fetch(`/api/v1/organizations/${TEST_ORG}${path}`, { method, headers: { Cookie: auth, Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
const passage = { bookKey: 'DAN', startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 2 };
const payload = (packKey: string) => ({ packKey, version: 1, locale: 'en', sourceType: 'Scripture', documents: [{ name: 'Daniel', units: [1, 2, 3].map(n => ({ citation: `Daniel 1:${n}`, bookKey: 'DAN', chapter: 1, verse: n, ordinal: n, text: `This is canonical verse number ${n} for ${packKey}.` })) }] });
it('serves a student session history page and CSV export instead of 404',async()=>{
 const {student}=await setup('session-history-route');
 const history=await call(`/students/${student.userId}/sessions?limit=30`);
 expect(history.status).toBe(200);
 expect(await history.json()).toEqual({sessions:[],nextBefore:null});
 const csv=await call(`/students/${student.userId}/export.csv`);
 expect(csv.status).toBe(200);
 expect(csv.headers.get('content-type')).toContain('text/csv');
 expect((await csv.text()).length).toBeGreaterThan(0);
});
it('gates the season assignment roster to admins while students see only their own',async()=>{
 const {season,pack,student}=await setup('roster-gate');
 expect((await call(`/seasons/${season.id}/assignments`,'POST',{studentUserId:student.userId,contentPackId:pack.id,type:'PrimarySpecialist',range:passage})).status).toBe(200);
 // Content Manager adult user, inserted directly (same pattern as pbe-materials.test.ts).
 const salt = Buffer.alloc(16, 7);
 const hash = `pbkdf2:${salt.toString('base64')}:${pbkdf2Sync('Admin!123', salt, 100000, 32, 'sha256').toString('base64')}`;
 await app.db.prepare("INSERT INTO Users(id,org_id,user_name,display_name,kind,role,password_hash,credential_version) VALUES(?,?,?,?,?,?,?,?)")
  .bind(crypto.randomUUID(), TEST_ORG, 'roster-content-manager', 'Roster content manager', 'Adult', 'Content Manager', hash, 'v1').run();
 const cmLogin = await app.fetch('/api/v1/auth/login', { method: 'POST', headers: { Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'roster-content-manager', password: 'Admin!123' }) });
 const cmCookie = cmLogin.headers.get('set-cookie')!.split(';')[0];
 // Content Manager is neither admin nor learner: the enriched roster is denied.
 expect((await call(`/seasons/${season.id}/assignments`, 'GET', undefined, cmCookie)).status).toBe(403);
 // Season detail itself stays reachable for the Content Manager (only the roster is gated).
 expect((await call(`/seasons/${season.id}`, 'GET', undefined, cmCookie)).status).toBe(200);
 // Student still sees only their own assignments.
 const studentLogin = await app.fetch('/api/v1/auth/login', { method: 'POST', headers: { Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'roster-gate', password: 'Testing!123' }) });
 const studentCookie = studentLogin.headers.get('set-cookie')!.split(';')[0];
 const own = await call(`/seasons/${season.id}/assignments`, 'GET', undefined, studentCookie);
 expect(own.status).toBe(200);
 const ownList = await own.json() as { studentUserId: string }[];
 expect(ownList).toHaveLength(1);
 expect(ownList[0].studentUserId).toBe(student.userId);
 // Owner keeps the full enriched roster.
 const full = await call(`/seasons/${season.id}/assignments`);
 expect(full.status).toBe(200);
 const fullList = await full.json() as { studentUserId: string; studentDisplayName: string | null }[];
 expect(fullList.some(a => a.studentUserId === student.userId && a.studentDisplayName === 'roster-gate')).toBe(true);
});
it('excludes legacy mastery from current coverage without dropping review evidence',async()=>{
 const {season,pack,student}=await setup('legacy-mastery');await call(`/seasons/${season.id}/assignments`,'POST',{studentUserId:student.userId,contentPackId:pack.id,type:'PrimarySpecialist',range:passage});
 const sources=await (await call(`/content-packs/${pack.id}/source-units`)).json() as {id:string;verse:number}[];const source=sources.find(s=>s.verse===1)!;
 const store=new Store(app.db as unknown as D1Database),value={studentUserId:student.userId,sourceUnitId:source.id,level:'Mastered',algorithmVersion:'v1-scaffold',reviewDueAt:'2020-01-01T00:00:00Z'};
 await store.insert('mastery','legacy-test',TEST_ORG,value,{seasonId:season.id,ownerId:student.userId});
 let coverage=await (await call(`/seasons/${season.id}/coverage`)).json() as {students:{masteredCount:number;reviewDueCount:number}[]};expect(coverage.students[0]).toMatchObject({masteredCount:0,reviewDueCount:1});
 await store.put('mastery','legacy-test',TEST_ORG,{...value,algorithmVersion:'v3-partial-credit'},1);
 coverage=await (await call(`/seasons/${season.id}/coverage`)).json() as typeof coverage;expect(coverage.students[0].masteredCount).toBe(1);
});
it('reports every assignment range in coverage while keeping the deduplicated verse total', async () => {
 const twoBook = { packKey: 'coverage-ranges', version: 1, locale: 'en', sourceType: 'Scripture', documents: [
  { name: 'Daniel', units: [1, 2, 3].map(n => ({ citation: `Daniel 1:${n}`, bookKey: 'DAN', chapter: 1, verse: n, ordinal: n, text: `Canonical Daniel verse ${n} for coverage ranges.` })) },
  { name: 'Numbers', units: [1, 2, 3].map(n => ({ citation: `Numbers 1:${n}`, bookKey: 'NUM', chapter: 1, verse: n, ordinal: 100 + n, text: `Canonical Numbers verse ${n} for coverage ranges.` })) },
 ] };
 const packResponse = await call('/content-packs/import', 'POST', twoBook);
 expect(packResponse.status).toBe(200);
 const pack = await packResponse.json() as { id: string };
 const season = await (await call('/seasons', 'POST', { name: 'coverage-ranges', yearLabel: '2026', ruleProfileKey: 'PBE_STYLE_V1' })).json() as { id: string };
 const full = [{ bookKey: 'DAN', startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 3 }, { bookKey: 'NUM', startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 3 }];
 expect((await call(`/seasons/${season.id}/scope`, 'POST', { contentPackId: pack.id, includes: full, excludes: [] })).status).toBe(204);
 const mkStudent = async (name: string) => (await (await call('/students', 'POST', { userName: name, displayName: name, password: 'Testing!123' })).json()) as { userId: string };
 const assign = async (studentUserId: string, type: string, range: object) => expect((await call(`/seasons/${season.id}/assignments`, 'POST', { studentUserId, contentPackId: pack.id, type, range })).status).toBe(200);
 type CoverageRow = { studentUserId: string; bookKey: string; startVerse: number; endVerse: number; rangeCount: number; otherRanges: { bookKey: string; startVerse: number; endVerse: number }[]; eligibleUnitCount: number };
 const row = async (studentUserId: string) => { const cov = await (await call(`/seasons/${season.id}/coverage`)).json() as { students: CoverageRow[] }; return cov.students.find(s => s.studentUserId === studentUserId)!; };
 const dan = (startVerse: number, endVerse: number) => ({ bookKey: 'DAN', startChapter: 1, startVerse, endChapter: 1, endVerse });
 const num = (startVerse: number, endVerse: number) => ({ bookKey: 'NUM', startChapter: 1, startVerse, endChapter: 1, endVerse });

 const single = await mkStudent('cov-single');
 await assign(single.userId, 'PrimarySpecialist', dan(1, 2));
 expect(await row(single.userId)).toMatchObject({ bookKey: 'DAN', startVerse: 1, endVerse: 2, rangeCount: 1, otherRanges: [], eligibleUnitCount: 2 });

 const disjoint = await mkStudent('cov-disjoint');
 await assign(disjoint.userId, 'PrimarySpecialist', dan(1, 1));
 await assign(disjoint.userId, 'RequiredCoverage', dan(3, 3));
 const disjointRow = await row(disjoint.userId);
 expect(disjointRow).toMatchObject({ rangeCount: 2, eligibleUnitCount: 2 });
 expect(disjointRow.otherRanges).toEqual([dan(3, 3)]);

 const overlapping = await mkStudent('cov-overlap');
 await assign(overlapping.userId, 'PrimarySpecialist', dan(1, 2));
 await assign(overlapping.userId, 'RequiredCoverage', dan(2, 3));
 expect(await row(overlapping.userId)).toMatchObject({ rangeCount: 2, eligibleUnitCount: 3 }); // verse 2 counted once

 const multiBook = await mkStudent('cov-books');
 await assign(multiBook.userId, 'PrimarySpecialist', dan(1, 2));
 await assign(multiBook.userId, 'RequiredCoverage', num(1, 2));
 const multiBookRow = await row(multiBook.userId);
 expect(multiBookRow).toMatchObject({ rangeCount: 2, eligibleUnitCount: 4 });
 expect(multiBookRow.otherRanges).toEqual([num(1, 2)]);
}, 30000);
it('atomically rejects assignment writes after a student has become inactive',async()=>{
 const {student,season}=await setup('inactive-transaction');await app.db.prepare('UPDATE Users SET active=0 WHERE id=?').bind(student.userId).run();
 const db=app.db as unknown as D1Database,store=new Store(db),ctx={env:{DB:db},orgId:TEST_ORG,actor:{userId:'coach'},store} as unknown as RequestContext;
 await expect(atomic(ctx,'race-test',[store.insertion('assignment','must-not-exist',TEST_ORG,{studentUserId:student.userId},{seasonId:season.id})],[{kind:'@active-user',id:student.userId,revision:0}])).rejects.toThrow('record changed');
 expect(await store.get('assignment','must-not-exist',TEST_ORG)).toBeNull();
});
async function setup(key: string) {
    const packResponse = await call('/content-packs/import', 'POST', payload(key));
    expect(packResponse.status).toBe(200);
    const pack = await packResponse.json() as {
        id: string;
    };
    const seasonResponse = await call('/seasons', 'POST', { name: key, yearLabel: '2026', ruleProfileKey: 'PBE_STYLE_V1' });
    expect(seasonResponse.status).toBe(201);
    const season = await seasonResponse.json() as {
        id: string;
    };
    const studentResponse = await call('/students', 'POST', { userName: key, displayName: key, password: 'Testing!123' });
    expect(studentResponse.status).toBe(201);
    const student = await studentResponse.json() as {
        userId: string;
    };
    expect((await call(`/seasons/${season.id}/scope`, 'POST', { contentPackId: pack.id, includes: [passage], excludes: [{ ...passage, startVerse: 2 }] })).status).toBe(204);
    return { pack, season, student };
}
it('replays coach setup with exclusion-aware scope, assignments, difficulty, coverage and irreversible lifecycle', async () => {
    const { pack, season, student } = await setup('lifecycle');
    const prefix = `/seasons/${season.id}`;
    const assign = await call(`${prefix}/assignments`, 'POST', { studentUserId: student.userId, contentPackId: pack.id, type: 'PrimarySpecialist', range: passage, difficulty: 'Foundation' });
    expect(assign.status).toBe(200);
    const assignment = await assign.json() as {
        id: string;
    };
    expect((await (await call(prefix)).json() as {
        scopeUnitCount: number;
    }).scopeUnitCount).toBe(1);
    const summaries = await (await call('/seasons')).json() as {
        id: string;
        scopeUnitCount: number;
        assignmentCount: number;
    }[];
    expect(summaries.find(s => s.id === season.id)).toMatchObject({ scopeUnitCount: 1, assignmentCount: 1 });
    const coverage = await (await call(`${prefix}/coverage`)).json() as {
        students: {
            eligibleUnitCount: number;
        }[];
    };
    expect(coverage.students[0].eligibleUnitCount).toBe(1);
    expect((await call(`${prefix}/students/${student.userId}/difficulty`, 'PUT', { difficulty: 'Advanced' })).status).toBe(200);
    expect((await call(`${prefix}/activate`, 'POST')).status).toBe(200);
    expect((await call(`${prefix}/scope`, 'POST', { contentPackId: pack.id, includes: [passage], excludes: [] })).status).toBe(400);
    expect((await call(`${prefix}/assignments/${assignment.id}/passage`, 'PUT', { ...passage, startVerse: 2 })).status).toBe(400);
    expect((await call(`/content-packs/${pack.id}`, 'DELETE')).status).toBe(409);
    expect((await call(`${prefix}/close`, 'POST')).status).toBe(204);
    expect((await call(`${prefix}/assignments/${assignment.id}`, 'DELETE')).status).toBe(400);
    expect((await call(`${prefix}/activate`, 'POST')).status).toBe(400);
    expect((await call(`${prefix}/archive`, 'POST')).status).toBe(204);
    expect((await call(`${prefix}/close`, 'POST')).status).toBe(400);
}, 30000);
it('keeps difficulty out of assignment saves; only the difficulty endpoint moves it', async () => {
    const { pack, season, student } = await setup('difficulty-ownership');
    const prefix = `/seasons/${season.id}`;
    // A difficulty value carried by an assignment save is ignored: the new
    // membership keeps its Standard default instead of the smuggled value.
    const assign = await call(`${prefix}/assignments`, 'POST', { studentUserId: student.userId, contentPackId: pack.id, type: 'PrimarySpecialist', range: passage, difficulty: 'Advanced' });
    expect(assign.status).toBe(200);
    expect((await assign.json() as { difficulty: string }).difficulty).toBe('Standard');
    const listed = await (await call(`${prefix}/assignments`)).json() as { difficulty: string }[];
    expect(listed.map(a => a.difficulty)).toEqual(['Standard']);
    // The explicit coach endpoint is what moves it…
    expect((await call(`${prefix}/students/${student.userId}/difficulty`, 'PUT', { difficulty: 'Foundation' })).status).toBe(200);
    // …and a later assignment save — even one naming another difficulty —
    // leaves the set value exactly where it was.
    const again = await call(`${prefix}/assignments`, 'POST', { studentUserId: student.userId, contentPackId: pack.id, type: 'RequiredCoverage', range: passage, difficulty: 'Advanced' });
    expect(again.status).toBe(200);
    expect((await again.json() as { difficulty: string }).difficulty).toBe('Foundation');
    const relisted = await (await call(`${prefix}/assignments`)).json() as { difficulty: string }[];
    expect(relisted.length).toBe(2);
    expect(relisted.every(a => a.difficulty === 'Foundation')).toBe(true);
}, 30000);
it('rolls back every season deletion statement when scoped cleanup fails', async () => {
    const { pack, season, student } = await setup('delete-season-rollback');
    const prefix = `/seasons/${season.id}`;
    expect((await call(`${prefix}/assignments`, 'POST', { studentUserId: student.userId, contentPackId: pack.id, type: 'PrimarySpecialist', range: passage })).status).toBe(200);
    expect((await call(`${prefix}/activate`, 'POST')).status).toBe(200);
    await app.db.prepare("INSERT INTO PracticeRoomComponents(org_id,season_id,room_id,hash,data) VALUES(?,?,?,?,?)").bind(TEST_ORG, season.id, 'room-delete-rollback', 'hash-delete-rollback', '{}').run();
    await app.db.prepare("CREATE TRIGGER RejectSeasonComponentDelete BEFORE DELETE ON PracticeRoomComponents BEGIN SELECT RAISE(ABORT,'test season delete rejection'); END").run();
    try {
        expect((await call(prefix, 'DELETE')).status).toBe(503);
    }
    finally {
        await app.db.prepare('DROP TRIGGER RejectSeasonComponentDelete').run();
    }
    expect((await call(prefix)).status).toBe(200);
    expect(await app.db.prepare('SELECT count(*) AS count FROM Records WHERE org_id=? AND season_id=?').bind(TEST_ORG, season.id).first('count')).toBeGreaterThan(0);
    expect(await app.db.prepare('SELECT count(*) AS count FROM PracticeRoomComponents WHERE org_id=? AND season_id=?').bind(TEST_ORG, season.id).first('count')).toBe(1);
}, 30000);
it('deletes a prepared but non-active season', async () => {
    const { season } = await setup('delete-season-prepared');
    const prefix = `/seasons/${season.id}`;
    expect((await call(prefix, 'DELETE')).status).toBe(204);
    expect((await call(prefix)).status).toBe(404);
}, 30000);
it('deletes an active season and its scoped records without touching another season or shared books', async () => {
    const { pack, season, student } = await setup('delete-season');
    const prefix = `/seasons/${season.id}`;
    expect((await call(`${prefix}/assignments`, 'POST', { studentUserId: student.userId, contentPackId: pack.id, type: 'PrimarySpecialist', range: passage })).status).toBe(200);
    expect((await call(`${prefix}/activate`, 'POST')).status).toBe(200);
    const otherResponse = await call('/seasons', 'POST', { name: 'other-season', yearLabel: '2026', ruleProfileKey: 'PBE_STYLE_V1' });
    const other = await otherResponse.json() as { id: string };
    await app.db.prepare("INSERT INTO Records(kind,id,org_id,season_id,owner_id,data) VALUES('attempt','delete-season-history',?,?,?,'{}'),('attempt','other-season-history',?,?,?,'{}')")
        .bind(TEST_ORG, season.id, student.userId, TEST_ORG, other.id, student.userId).run();
    await app.db.prepare("INSERT INTO PracticeRoomComponents(org_id,season_id,room_id,hash,data) VALUES(?,?,?,?,?)")
        .bind(TEST_ORG, season.id, 'room-delete-season', 'hash-delete-season', '{}').run();
    expect((await call(prefix, 'DELETE')).status).toBe(204);
    expect((await call(prefix)).status).toBe(404);
    expect(await app.db.prepare('SELECT count(*) AS count FROM Records WHERE org_id=? AND season_id=?').bind(TEST_ORG, season.id).first('count')).toBe(0);
    expect(await app.db.prepare('SELECT count(*) AS count FROM PracticeRoomComponents WHERE org_id=? AND season_id=?').bind(TEST_ORG, season.id).first('count')).toBe(0);
    expect(await app.db.prepare("SELECT count(*) AS count FROM Records WHERE kind='attempt' AND id='other-season-history' AND season_id=?").bind(other.id).first('count')).toBe(1);
    const remainingPacks = await call('/content-packs');
    expect(remainingPacks.status).toBe(200);
    expect((await remainingPacks.json() as { id: string }[]).some(item => item.id === pack.id)).toBe(true);
    expect((await call(`/seasons/${other.id}`)).status).toBe(200);
}, 30000);
it('validates entire import before writes and requires a new version for changed text', async () => {
    const input = payload('rollback');
    input.documents[0].units[2].text = '';
    expect((await call('/content-packs/import', 'POST', input)).status).toBe(400);
    expect(await app.db.prepare("SELECT COUNT(*) AS count FROM Records WHERE kind='pack' AND json_extract(data,'$.packKey')='rollback'").first('count')).toBe(0);
    const first = await call('/content-packs/import', 'POST', payload('immutable'));
    expect(first.status).toBe(200);
    const saved = await first.json() as {
        id: string;
    };
    expect((await (await call('/content-packs/import', 'POST', payload('immutable'))).json() as {
        id: string;
    }).id).toBe(saved.id);
    const changed = payload('immutable');
    changed.documents[0].units[0].text = 'Changed wording';
    expect((await call('/content-packs/import', 'POST', changed)).status).toBe(400);
    expect((await call(`/content-packs/${saved.id}`, 'DELETE')).status).toBe(204);
    expect(await app.db.prepare("SELECT COUNT(*) AS count FROM Records WHERE kind='source' AND owner_id=?").bind(saved.id).first('count')).toBe(0);
});
it('rolls back a content pack and audit when D1 rejects a source in the transactional import', async () => {
    await app.db.prepare("CREATE TRIGGER RejectTestSource BEFORE INSERT ON Records WHEN NEW.kind='source' AND json_extract(NEW.data,'$.canonicalText')='REJECT-THIS-SOURCE' BEGIN SELECT RAISE(ABORT,'test source rejection'); END").run();
    try {
        const input = payload('database-rollback');
        input.documents[0].units[1].text = 'REJECT-THIS-SOURCE';
        expect((await call('/content-packs/import', 'POST', input)).status).toBe(503);
        expect(await app.db.prepare("SELECT count(*) AS count FROM Records WHERE kind='pack' AND json_extract(data,'$.packKey')='database-rollback'").first('count')).toBe(0);
    }
    finally {
        await app.db.prepare('DROP TRIGGER RejectTestSource').run();
    }
});
it('keeps immutable nested session card history from losing its source pack', async () => {
    const response = await call('/content-packs/import', 'POST', payload('session-history'));
    const pack = await response.json() as {
        id: string;
    };
    const sources = await (await call(`/content-packs/${pack.id}/source-units`)).json() as {
        id: string;
    }[];
    await app.db.prepare("INSERT INTO Records(kind,id,org_id,data) VALUES('session','history-session',?,?)").bind(TEST_ORG, JSON.stringify({ cards: [{ sourceUnitId: sources[0].id }] })).run();
    expect((await call(`/content-packs/${pack.id}`, 'DELETE')).status).toBe(409);
});
it('rejects foreign content identifiers and student management while reset and deactivation revoke sessions', async () => {
    const { pack, season, student } = await setup('privacy');
    const foreign = '22222222-2222-4222-8222-222222222222';
    await app.db.prepare('INSERT INTO Organizations(id,name,slug) VALUES(?,?,?)').bind(foreign, 'Foreign', 'foreign').run();
    await app.db.prepare("INSERT INTO Records(kind,id,org_id,data) VALUES('pack','foreign-pack',?,?)").bind(foreign, JSON.stringify({ id: 'foreign-pack', isActive: true })).run();
    expect((await call(`/seasons/${season.id}/scope`, 'POST', { contentPackId: 'foreign-pack', includes: [passage], excludes: [] })).status).toBe(404);
    const login = async (password: string) => (await app.fetch('/api/v1/auth/login', { method: 'POST', headers: { Origin: 'https://erudoza.test' }, body: JSON.stringify({ identifier: 'privacy', password }) }));
    const studentCookie = (await login('Testing!123')).headers.get('set-cookie')!.split(';')[0];
    expect((await call('/students', 'GET', undefined, studentCookie)).status).toBe(403);
    expect((await call(`/content-packs/${pack.id}/source-units`, 'GET', undefined, studentCookie)).status).toBe(403);
    expect((await call(`/students/${student.userId}/password`, 'POST', { password: 'Changed!123' })).status).toBe(204);
    expect((await app.fetch('/api/v1/me', { headers: { Cookie: studentCookie } })).status).toBe(401);
    const freshCookie = (await login('Changed!123')).headers.get('set-cookie')!.split(';')[0];
    expect((await call(`/students/${student.userId}/state`, 'PUT', { isActive: false })).status).toBe(204);
    expect((await app.fetch('/api/v1/me', { headers: { Cookie: freshCookie } })).status).toBe(401);
    expect((await call(`/seasons/${season.id}/assignments`, 'POST', { studentUserId: student.userId, contentPackId: pack.id, type: 'PrimarySpecialist', range: passage })).status).toBe(400);
}, 30000);
it('retains membership and history after removing a student assignment', async () => {
    const { pack, season, student } = await setup('removal');
    const prefix = `/seasons/${season.id}`;
    const result = await call(`${prefix}/assignments`, 'POST', { studentUserId: student.userId, contentPackId: pack.id, type: 'RequiredCoverage', range: passage });
    const a = await result.json() as {
        id: string;
    };
    expect((await call(`${prefix}/assignments/${a.id}`, 'DELETE')).status).toBe(204);
    expect((await (await call(`${prefix}/assignments`)).json())).toEqual([]);
    expect(await app.db.prepare("SELECT COUNT(*) AS count FROM Records WHERE kind='membership' AND season_id=?").bind(season.id).first('count')).toBe(1);
    expect((await (await call(prefix)).json() as {
        status: string;
    }).status).toBe('ContentReady');
});
it('KRONO-83: the role on a saved assignment can be changed by the coach and by the learner themself', async () => {
    const { season, pack, student } = await setup('krono83-role');
    expect((await call(`/seasons/${season.id}/scope`, 'POST', { contentPackId: pack.id, includes: [passage], excludes: [] })).status).toBe(204);
    const created = await (await call(`/seasons/${season.id}/assignments`, 'POST', { studentUserId: student.userId, contentPackId: pack.id, type: 'RequiredCoverage', range: passage })).json() as { id: string };
    // Coach route: change applies in place (same id), invalid roles are rejected without moving the stored type.
    expect((await call(`/seasons/${season.id}/assignments/${created.id}/role`, 'PUT', { type: 'OptionalReview' })).status).toBe(204);
    const roster = await (await call(`/seasons/${season.id}/assignments`)).json() as { id: string; type: string }[];
    expect(roster.find(a => a.id === created.id)?.type).toBe('OptionalReview');
    expect((await call(`/seasons/${season.id}/assignments/${created.id}/role`, 'PUT', { type: 'Bogus' })).status).toBe(400);
    const after = await (await call(`/seasons/${season.id}/assignments`)).json() as { id: string; type: string }[];
    expect(after.find(a => a.id === created.id)?.type).toBe('OptionalReview');
    // Personal route: the learner re-roles their own assignment back.
    const login = await app.fetch('/api/v1/auth/login', { method: 'POST', headers: { Origin: 'https://erudoza.test', 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: 'krono83-role', password: 'Testing!123' }) });
    const studentCookie = login.headers.get('set-cookie')!.split(';')[0];
    expect((await call(`/seasons/${season.id}/my-assignments/${created.id}/role`, 'PUT', { type: 'PrimarySpecialist' }, studentCookie)).status).toBe(204);
    const mine = await (await call(`/seasons/${season.id}/my-assignments`, 'GET', undefined, studentCookie)).json() as { id: string; type: string }[];
    expect(mine.find(a => a.id === created.id)?.type).toBe('PrimarySpecialist');
    // A second student's assignment is not reachable through the personal route.
    const student2 = await (await call('/students', 'POST', { userName: 'krono83-other', displayName: 'Other', password: 'Testing!123' })).json() as { userId: string };
    const theirs = await (await call(`/seasons/${season.id}/assignments`, 'POST', { studentUserId: student2.userId, contentPackId: pack.id, type: 'PrimarySpecialist', range: passage })).json() as { id: string };
    expect((await call(`/seasons/${season.id}/my-assignments/${theirs.id}/role`, 'PUT', { type: 'OptionalReview' }, studentCookie)).status).toBe(404);
});
