import {cooperation,continueCooperation,cooperationStudents} from './pbe/cooperation-progress';
import { coverage } from './application/coverage';
import type { RequestContext } from './types';
import { admin, body, HttpError, json, noContent, requiredString } from './types';
import { hashUserPassword } from './auth';
import { administrationBudget, assertStorageCapacity, storageCapacityGuard } from './admin-limits';
import { content } from './application/content';
import { library } from './application/library';
import { notebook } from './application/notebook';
import { atomic, contains, deletion, difficulty, editable, effectiveSources, fail, id, memberId, range, scopeDto, scopePacks, scopeSources, seasonSummaries, student, students, learner, requireLearner, studentAssignments, validatePackRanges } from './application/model';
import type { Assignment, Membership, Pack, Scope, Season } from './application/model';
import { buildAssignmentNotification } from './application/notifications';
import { leaderboard, seasonLeaderboard } from './training/social';
import { studentDashboard } from './application/student-dashboard';
import { coachInsights, engagementOverview, studentExportCsv, studentSessionHistory } from './application/engagement';
import { buildRoomRecap } from './practice/room-history';
import { listSeasonRoomIds, wipeSeasonObjects } from './practice/wipe';
import { pbeMaterials } from './application/pbe-materials';
export { effectiveSources } from './application/model';
async function mapSeason(ctx: RequestContext, s: Season) { return { ...s, scopeUnitCount: (await effectiveSources(ctx, s.id)).length, assignmentCount: (await studentAssignments(ctx,s.id)).length }; }
export async function handleApplication(ctx: RequestContext): Promise<Response | null> {
    const { request, path, store, orgId } = ctx, method = request.method;
    if (orgId !== ctx.actor.organizationId)
        throw new HttpError(403, 'Organization access denied.');
    if ((path === '' || path === '/') && method === 'GET')
        return json(await ctx.env.DB.prepare('SELECT id,name,slug FROM Organizations WHERE id=?').bind(orgId).first());
    if (path === '/seasons' && method === 'GET')
        return json(await seasonSummaries(ctx));
    if (path === '/engagement' && method === 'GET') {
        admin(ctx.actor);
        return json(await engagementOverview(ctx));
    }
    if (path === '/coach-insights' && method === 'GET') {
        admin(ctx.actor);
        return json(await coachInsights(ctx));
    }
    // Leaderboard is visible to learners and coaches; the handler scopes
    // visibility itself (students see opt-in teammates only, coaches see all).
    if (path === '/leaderboard' && method === 'GET') {
        await requireLearner(ctx);
        return json(await leaderboard(ctx, new URL(request.url)));
    }
    // Season-scoped leaderboard: membership, privacy and ranking are scoped
    // by the handler (season members only; students see opt-in teammates).
    const seasonBoardMatch = path.match(/^\/seasons\/([^/]+)\/leaderboard$/);
    if (seasonBoardMatch && method === 'GET') {
        await requireLearner(ctx);
        return json(await seasonLeaderboard(ctx, seasonBoardMatch[1], new URL(request.url)));
    }
    // Completed-room recap for the requesting member; 404 unless they were in the room, 409 unless completed.
    const roomRecapMatch = path.match(/^\/practice\/rooms\/([a-f0-9-]{36})\/recap$/i);
    if (roomRecapMatch && method === 'GET') {
        const recap = await buildRoomRecap(ctx, roomRecapMatch[1].toLowerCase());
        if (!recap)
            throw new HttpError(404, 'Room recap not found.');
        return json(recap);
    }
    // PBE material releases + news authorize themselves per endpoint (requireLearner for
    // student reads, contentAccess for draft-level management by Owner and Content
    // Manager only — regular Admins are denied outright, Owner-only for
    // review/publish); they must run before the blanket admin gate so students are
    // not rejected outright.
    const pbeMaterialsResult = await pbeMaterials(ctx);
    if (pbeMaterialsResult) return pbeMaterialsResult;
    const seasonMatch = path.match(/^\/seasons\/([^/]+)(.*)$/);
    if (seasonMatch && (!seasonMatch[2] || seasonMatch[2] === '/assignments') && method === 'GET') {
        const s = await store.require<Season>('season', seasonMatch[1], orgId);
        if (!seasonMatch[2])
            return json(await mapSeason(ctx, s.value));
        if (ctx.actor.kind !== 'Student')
            admin(ctx.actor);
        const list = await store.list<Assignment>('assignment', orgId, { seasonId: s.value.id, ...(ctx.actor.kind === 'Student' ? { ownerId: ctx.actor.userId } : {}) });
        const usersById = new Map((await students(ctx)).map(u => [u.userId, u]));
        const memberships = new Map((await store.list<Membership>('membership', orgId, { seasonId: s.value.id })).map(m => [m.studentUserId ?? m.userId, m]));
        return json(list.filter(a => usersById.has(a.studentUserId)).map(a => ({ ...a, studentDisplayName: usersById.get(a.studentUserId)?.displayName ?? null, studentUserName: usersById.get(a.studentUserId)?.userName ?? null, difficulty: memberships.get(a.studentUserId)?.difficulty ?? 'Standard' })));
    }
    if (!/^\/(students|seasons|content-packs|scripture-catalog|library)(\/|$)/.test(path))
        return null;
    const notebookResult = await notebook(ctx);
    if (notebookResult)
        return notebookResult;
    const libraryResult = await library(ctx);
    if (libraryResult)
        return libraryResult;
    // Learner-scoped personal assignment routes authorize themselves with requireLearner;
    // they must run before the blanket admin gate so students are not rejected outright.
    const personalSeason = !!seasonMatch && (seasonMatch[2] === '/my-assignments' || seasonMatch[2] === '/my-difficulty' || /^\/my-assignments\/[^/]+(?:\/role)?$/.test(seasonMatch[2]));
    if (!personalSeason) admin(ctx.actor);
    if(seasonMatch&&/^\/pbe-cooperation(?:\/(?:continue|students))?$/.test(seasonMatch[2])){
        const seasonId=seasonMatch[1],suffix=seasonMatch[2];
        if(method==='GET')return json(suffix.endsWith('/students')?await cooperationStudents(ctx,seasonId,new URL(request.url)):await cooperation(ctx,seasonId,'CoachSummary'));
        if(method==='POST'&&suffix.endsWith('/continue')){const input=await body<{seasonId:string;workId?:string}>(request);if(input.seasonId!==seasonId)throw new HttpError(400,'Choose the route season.');return json(await continueCooperation(ctx,input,'CoachContinue'));}
        return null;
    }
    if (path.startsWith('/scripture-catalog') || path === '/content-packs/import' || path === '/content-packs/import-from-catalog')
        throw new HttpError(410, 'Manual imports have been retired. Choose books from the built-in NKJV library.');
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !personalSeason)
        await administrationBudget(ctx);
    if (path === '/students' && method === 'GET')
        return json(await students(ctx));
    if (path === '/students' && method === 'POST') {
        const input = await body<{
            userName: string;
            displayName: string;
            password: string;
        }>(request, 4096), userName = requiredString(input.userName, 'Username', 100).toLowerCase(), displayName = requiredString(input.displayName, 'Display name', 200);
        if (!/^[a-z0-9][a-z0-9._-]*$/.test(userName))
            return fail('Use letters, numbers, dots, underscores or hyphens for usernames.');
        if (await ctx.env.DB.prepare('SELECT id FROM Users WHERE user_name=? OR email=?').bind(userName, userName).first())
            throw new HttpError(409, 'That username is already in use.');
        if (typeof input.password !== 'string')
            return fail('Password is required.');
        await assertStorageCapacity(ctx, 'students');
        await administrationBudget(ctx, true);
        const userId = id(), password = await hashUserPassword(ctx.env, orgId, userId, input.password);
        await atomic(ctx, 'student.create', [storageCapacityGuard(ctx, 'students'), ctx.env.DB.prepare("INSERT INTO Users(id,org_id,user_name,display_name,kind,role,password_hash,credential_version,created_at) VALUES(?,?,?,?,'Student','Student',?,?,?)").bind(userId, orgId, userName, displayName, password, id(), Date.now())]);
        return json({ userId, userName, displayName, email: null, isActive: true }, 201);
    }
    const studentMatch = path.match(/^\/students\/([^/]+)\/(password|state)$/);
    const dashboardMatch = path.match(/^\/students\/([^/]+)\/dashboard$/);
    if (dashboardMatch && method === 'GET')
        return json(await studentDashboard(ctx, dashboardMatch[1]));
    const sessionHistoryMatch = path.match(/^\/students\/([^/]+)\/sessions$/);
    if (sessionHistoryMatch && method === 'GET') {
        const url = new URL(request.url);
        const limit = Number(url.searchParams.get('limit'));
        return json(await studentSessionHistory(ctx, sessionHistoryMatch[1], url.searchParams.get('before') ?? undefined, Number.isFinite(limit) ? limit : 30));
    }
    const sessionExportMatch = path.match(/^\/students\/([^/]+)\/export\.csv$/);
    if (sessionExportMatch && method === 'GET')
        return new Response(await studentExportCsv(ctx, sessionExportMatch[1]), { headers: { 'Content-Type': 'text/csv' } });
    if (studentMatch && (studentMatch[2] === 'password' && method === 'POST' || studentMatch[2] === 'state' && method === 'PUT')) {
        await student(ctx, studentMatch[1]);
        const input = await body<{
            password: string;
            isActive: boolean;
        }>(request, 4096);
        if (studentMatch[2] === 'password') {
            if (typeof input.password !== 'string')
                return fail('Password is required.');
            await administrationBudget(ctx, true);
            await atomic(ctx, 'student.password.reset', [ctx.env.DB.prepare("UPDATE Users SET password_hash=?,credential_version=? WHERE id=? AND org_id=? AND kind='Student'").bind(await hashUserPassword(ctx.env, orgId, studentMatch[1], input.password), id(), studentMatch[1], orgId)]);
        }
        else {
            if (typeof input.isActive !== 'boolean')
                return fail('isActive must be a boolean.');
            await atomic(ctx, 'student.state', [ctx.env.DB.prepare("UPDATE Users SET credential_version=CASE WHEN active<>? THEN ? ELSE credential_version END,active=? WHERE id=? AND org_id=? AND kind='Student'").bind(+input.isActive, id(), +input.isActive, studentMatch[1], orgId)]);
        }
        return noContent();
    }
    const contentResult = await content(ctx);
    if (contentResult)
        return contentResult;
    if (path === '/seasons' && method === 'POST') {
        const input = await body<{
            name: string;
            yearLabel: string;
            ruleProfileKey: string;
            startDate?: string;
            targetCompetitionDate?: string;
        }>(request, 4096);
        if (input.ruleProfileKey !== 'PBE_STYLE_V1')
            return fail('Rule profile was not found.');
        const date = (v: unknown) => { if (v == null)
            return null; if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))
            return fail('Use an ISO calendar date.'); return v; };
        const s: Season = { id: id(), organizationId: orgId, name: requiredString(input.name, 'Season name'), yearLabel: requiredString(input.yearLabel, 'Year label', 40), ruleProfileKey: input.ruleProfileKey, ruleProfileVersion: 1, status: 'Draft', startDate: date(input.startDate), targetCompetitionDate: date(input.targetCompetitionDate), createdAtUtc: new Date().toISOString() };
        await assertStorageCapacity(ctx, 'seasons');
        await atomic(ctx, 'season.create', [storageCapacityGuard(ctx, 'seasons'), store.insertion('season', s.id, orgId, s)]);
        return json({ ...s, scopeUnitCount: 0, assignmentCount: 0 }, 201);
    }
    if (!seasonMatch)
        return null;
    const seasonId = seasonMatch[1], suffix = seasonMatch[2], saved = await store.require<Season>('season', seasonId, orgId), s = saved.value, guard = { kind: 'season', id: seasonId, revision: saved.revision };
    if (suffix === '' && method === 'DELETE') {
        // Durable Object room/report storage is invisible to D1: collect the
        // room ids first (the delete below removes the rows the lookup needs),
        // then wipe after the D1 delete succeeds. A failed revision guard
        // therefore never orphans object storage, and a failed wipe never
        // blocks the season delete — wipeSeasonObjects logs and swallows.
        // The wipe-pending tombstone rides the same batch as its LAST
        // statement (after the season sweep above, so the sweep cannot remove
        // it) and is cleared below only when every wipe succeeds; otherwise
        // the scheduled handler keeps draining it (see practice/wipe.ts).
        const roomIds = await listSeasonRoomIds(ctx.env, orgId, seasonId);
        await atomic(ctx, 'season.delete', [
            ctx.env.DB.prepare('DELETE FROM PracticeRoomComponents WHERE org_id=? AND season_id=?').bind(orgId, seasonId),
            ctx.env.DB.prepare('DELETE FROM Records WHERE org_id=? AND season_id=?').bind(orgId, seasonId),
            deletion(ctx, 'season', seasonId),
            store.insertion('season-wipe-pending', seasonId, orgId, { orgId, seasonId, roomIds }, { seasonId }),
        ], [guard]);
        const tally = await wipeSeasonObjects(ctx.env, orgId, seasonId, roomIds);
        if (tally.failed === 0)
            await store.remove('season-wipe-pending', seasonId, orgId);
        return noContent();
    }
    const updateSeason = () => store.update('season', seasonId, orgId, s, saved.revision);
    if (suffix === '/scope' && method === 'GET')
        return json(scopeDto((await store.get<Scope>('scope', seasonId, orgId))?.value ?? { contentPackId: null, includes: [], excludes: [] }));
    if (suffix === '/scope' && method === 'POST') {
        editable(s);
        if (s.status === 'Active')
            return fail('Season passages are locked.');
        const input = await body<Scope>(request, 65536);
        if (!input || typeof input !== 'object') return fail('Choose library books and passage ranges.');
        if (input.packs !== undefined && !Array.isArray(input.packs)) return fail('Choose library books.');
        const entries = scopePacks(input);
        if (!entries.length || entries.length > 66 || new Set(entries.map(p => p?.contentPackId)).size !== entries.length)
            return fail('Choose between 1 and 66 distinct books.');
        const packs = entries.map(p => {
            if (!p || typeof p.contentPackId !== 'string' || !Array.isArray(p.includes) || !p.includes.length || !Array.isArray(p.excludes ?? [])) return fail('Each book needs valid passage ranges.');
            return { contentPackId: p.contentPackId, includes: p.includes.map(range), excludes: (p.excludes ?? []).map(range) };
        });
        if (packs.reduce((total,p) => total+p.includes.length+p.excludes.length,0)>100) return fail('Use at most 100 include and exclude ranges.');
        const savedPacks = await store.getMany<Pack>('pack', packs.map(p => p.contentPackId), orgId);
        if (savedPacks.length !== packs.length) throw new HttpError(404, 'A selected book was not found.');
        const previous = await store.get<Scope>('scope', seasonId, orgId);
        const historicalIds=new Set(previous?scopePacks(previous.value).map(p=>p.contentPackId):[]);
        if(input.packs!==undefined&&savedPacks.some(p=>!p.value.isBuiltIn&&!historicalIds.has(p.value.id)))return fail('Choose new books from the built-in NKJV library.');
        await validatePackRanges(ctx, packs);
        const scope: Scope = scopeDto({contentPackId:null,includes:[],excludes:[],packs});
        s.status = (await scopeSources(ctx, scope)).length ? 'ContentReady' : 'Draft';
        await atomic(ctx, 'season.scope', [previous ? store.update('scope', seasonId, orgId, scope, previous.revision) : store.insertion('scope', seasonId, orgId, scope, { seasonId }), updateSeason()], [guard, ...savedPacks.map(p => ({kind:'pack',id:p.value.id,revision:p.revision}))]);
        return noContent();
    }
    if (suffix === '/activate' && method === 'POST') {
        editable(s);
        const problems: string[] = [];
        if (s.ruleProfileKey !== 'PBE_STYLE_V1')
            problems.push('A rule profile version is required.');
        if (!(await effectiveSources(ctx, seasonId)).length)
            problems.push('Competition scope must resolve to at least one source unit.');
        if (problems.length)
            return json({ activated: false, blockingProblems: problems }, 400);
        s.status = 'Active';
        await atomic(ctx, 'season.activate', [updateSeason()], [guard]);
        return json({ activated: true, blockingProblems: [] });
    }
    if (['/close', '/archive'].includes(suffix) && method === 'POST') {
        const next = suffix === '/close' ? 'Completed' : 'Archived';
        if (s.status === next)
            return noContent();
        if (s.status === 'Archived' || next === 'Completed' && s.status !== 'Active')
            return fail('Only active seasons can be closed. Archived seasons cannot be reopened.');
        s.status = next;
        await atomic(ctx, `season.${suffix.slice(1)}`, [updateSeason()], [guard]);
        return noContent();
    }
    const personal = suffix === '/my-assignments';
    if (personal) await requireLearner(ctx);
    if (personal && method === 'GET') {
        const membership = await store.get<Membership>('membership',memberId(seasonId,ctx.actor.userId),orgId);
        const assignments = await store.list<Assignment>('assignment',orgId,{seasonId,ownerId:ctx.actor.userId});
        // verseCount = the assignment range's true verse total from the season
        // scope sources, so the HQ "X of Y verses strong or mastered" line can
        // divide by the whole assignment instead of only the practiced rows.
        const scopeSources = assignments.length ? await effectiveSources(ctx, seasonId) : [];
        return json(assignments.map(a=>({...a,studentDisplayName:ctx.actor.displayName,difficulty:membership?.value.difficulty??'Standard',verseCount:new Set(scopeSources.filter(s=>s.contentPackId===a.contentPackId && contains(a,s)).map(s=>s.knowledgeUnitId ?? s.id)).size})));
    }
    const personalDelete=suffix.match(/^\/my-assignments\/([^/]+)$/);
    if (personalDelete && method === 'DELETE') {
        await requireLearner(ctx); editable(s);
        const a=await store.require<Assignment>('assignment',personalDelete[1],orgId);
        if(a.value.seasonId!==seasonId || a.value.studentUserId!==ctx.actor.userId) throw new HttpError(404,'Assignment was not found.');
        await atomic(ctx,'season.personal-assignment.remove',[deletion(ctx,'assignment',a.value.id)],[guard,{kind:'assignment',id:a.value.id,revision:a.revision},{kind:'@active-learner',id:ctx.actor.userId,revision:0}]);
        return noContent();
    }
    const personalRole = suffix.match(/^\/my-assignments\/([^/]+)\/role$/);
    if (personalRole && method === 'PUT') {
        // KRONO-83: a learner can re-role their own saved assignment. Mirrors
        // the personal DELETE above: own rows only, no season write, no
        // notification (a personal change does not notify the student themself).
        await requireLearner(ctx); editable(s);
        const a = await store.require<Assignment>('assignment', personalRole[1], orgId);
        if (a.value.seasonId !== seasonId || a.value.studentUserId !== ctx.actor.userId) throw new HttpError(404, 'Assignment was not found.');
        const input = await body<{ type: string }>(request, 4096);
        if (!['PrimarySpecialist', 'RequiredCoverage', 'OptionalReview'].includes(input.type)) return fail('Assignment type is invalid.');
        if (input.type !== a.value.type)
            await atomic(ctx, 'season.personal-assignment.role', [store.update('assignment', a.value.id, orgId, { ...a.value, type: input.type }, a.revision)], [guard, { kind: 'assignment', id: a.value.id, revision: a.revision }, { kind: '@active-learner', id: ctx.actor.userId, revision: 0 }]);
        return noContent();
    }
    if ((suffix === '/assignments' || personal) && method === 'POST') {
        editable(s);
        const input = await body<{
            studentUserId: string;
            contentPackId: string;
            range: unknown;
            type: string;
        }>(request, 8192);
        if(personal && input.studentUserId !== undefined) return fail('Personal assignments derive the learner from your account.');
        const user = personal ? await learner(ctx,ctx.actor.userId) : await student(ctx,input.studentUserId);
        if (!user.isActive)
            return fail('Reactivate the student before assigning passages.');
        if (!['PrimarySpecialist', 'RequiredCoverage', 'OptionalReview'].includes(input.type))
            return fail('Assignment type is invalid.');
        const r = range(input.range), p = await store.require<Pack>('pack', input.contentPackId, orgId);
        await validatePackRanges(ctx, [{contentPackId:p.value.id,includes:[r],excludes:[]}]);
        if (!(await effectiveSources(ctx, seasonId)).some(u => u.contentPackId === p.value.id && contains(r, u)))
            return fail('This assignment has no available passages inside the season scope.');
        // Difficulty is a per-student season setting, changed only through the
        // dedicated difficulty endpoints — an assignment save must never move
        // it as a side effect. The membership row is still created here (with
        // the Standard default) because assigning is what joins a student to
        // the season; an existing difficulty is preserved verbatim.
        const mid = memberId(seasonId, user.userId), old = await store.get<Membership>('membership', mid, orgId), d = old?.value.difficulty ?? 'Standard';
        const membership: Membership = { id: mid, seasonId, userId: user.userId, studentUserId: user.userId, difficulty: d };
        const a: Assignment = { id: id(), seasonId, studentUserId: user.userId, contentPackId: p.value.id, type: input.type, ...r, createdAtUtc: new Date().toISOString() };
        if (!personal && ['Draft', 'ContentReady'].includes(s.status))
            s.status = 'AssignmentsReady';
        const assignmentNotice = personal ? null : buildAssignmentNotification({ seasonId, seasonName: s.name, studentUserId: user.userId, actorUserId: ctx.actor.userId, actorDisplayName: ctx.actor.displayName, action: 'added', range: r });
        await atomic(ctx, 'season.assign', [store.insertion('assignment', a.id, orgId, a, { seasonId, ownerId: user.userId }), old ? store.update('membership', mid, orgId, membership, old.revision) : store.insertion('membership', mid, orgId, membership, { seasonId, ownerId: user.userId }), ...(personal ? [] : [updateSeason()]), ...(assignmentNotice ? [store.insertion('notification', assignmentNotice.id, orgId, assignmentNotice, { seasonId, ownerId: user.userId })] : [])], [guard, { kind: 'pack', id: p.value.id, revision: p.revision }, { kind: personal ? '@active-learner' : '@active-user', id: user.userId, revision: 0 }]);
        return json({ ...a, difficulty: d });
    }
    const diff = suffix.match(/^\/students\/([^/]+)\/difficulty$/);
    if (diff && method === 'PUT') {
        editable(s);
        await student(ctx, diff[1]);
        const input = await body<{
            difficulty: string;
        }>(request, 4096), d = difficulty(input.difficulty);
        if (!(await store.list<Assignment>('assignment', orgId, { seasonId, ownerId: diff[1] })).length)
            return fail('Assign this student to the season before setting difficulty.');
        const mid = memberId(seasonId, diff[1]), old = await store.get<Membership>('membership', mid, orgId), m: Membership = { id: mid, seasonId, userId: diff[1], studentUserId: diff[1], difficulty: d };
        await atomic(ctx, 'season.student-difficulty', [old ? store.update('membership', mid, orgId, m, old.revision) : store.insertion('membership', mid, orgId, m, { seasonId, ownerId: diff[1] }), updateSeason()], [guard]);
        return json({ difficulty: d });
    }
    if (suffix === '/my-difficulty' && method === 'PUT') {
        // The learner's own difficulty control: the explicit counterpart to
        // the coach endpoint above, scoped to the caller's own membership.
        // Like the coach rule, an assignment must exist first (assigning is
        // what creates the membership this setting lives on).
        editable(s);
        await requireLearner(ctx);
        const me = await learner(ctx, ctx.actor.userId);
        const input = await body<{
            difficulty: string;
        }>(request, 4096), d = difficulty(input.difficulty);
        if (!(await store.list<Assignment>('assignment', orgId, { seasonId, ownerId: me.userId })).length)
            return fail('Assign yourself to the season before setting difficulty.');
        const mid = memberId(seasonId, me.userId), old = await store.get<Membership>('membership', mid, orgId), m: Membership = { id: mid, seasonId, userId: me.userId, studentUserId: me.userId, difficulty: d };
        await atomic(ctx, 'season.my-difficulty', [old ? store.update('membership', mid, orgId, m, old.revision) : store.insertion('membership', mid, orgId, m, { seasonId, ownerId: me.userId })], [guard, { kind: '@active-learner', id: me.userId, revision: 0 }]);
        return json({ difficulty: d });
    }
    const assignmentRole = suffix.match(/^\/assignments\/([^/]+)\/role$/);
    if (assignmentRole && method === 'PUT') {
        // KRONO-83: re-role a saved assignment in place. The passage-correct
        // route below rewrites the range and keeps the type; this is its
        // counterpart for the type, keeping the id (and all progress) intact.
        editable(s);
        const a = await store.require<Assignment>('assignment', assignmentRole[1], orgId);
        await student(ctx, a.value.studentUserId);
        if (a.value.seasonId !== seasonId) throw new HttpError(404, 'Assignment was not found in this season.');
        const input = await body<{ type: string }>(request, 4096);
        if (!['PrimarySpecialist', 'RequiredCoverage', 'OptionalReview'].includes(input.type)) return fail('Assignment type is invalid.');
        if (input.type !== a.value.type) {
            const roleNotice = buildAssignmentNotification({ seasonId, seasonName: s.name, studentUserId: a.value.studentUserId, actorUserId: ctx.actor.userId, actorDisplayName: ctx.actor.displayName, action: 'updated', range: a.value });
            await atomic(ctx, 'season.assignment.role', [store.update('assignment', a.value.id, orgId, { ...a.value, type: input.type }, a.revision), updateSeason(), store.insertion('notification', roleNotice.id, orgId, roleNotice, { seasonId, ownerId: a.value.studentUserId })], [guard, { kind: 'assignment', id: a.value.id, revision: a.revision }]);
        }
        return noContent();
    }
    const assignmentMatch = suffix.match(/^\/assignments\/([^/]+)(\/passage)?$/);
    if (assignmentMatch && (method === 'DELETE' && !assignmentMatch[2] || method === 'PUT' && assignmentMatch[2])) {
        editable(s);
        const a = await store.require<Assignment>('assignment', assignmentMatch[1], orgId);
        await student(ctx,a.value.studentUserId);
        if (a.value.seasonId !== seasonId)
            throw new HttpError(404, 'Assignment was not found in this season.');
        if (method === 'DELETE') {
            if (s.status === 'AssignmentsReady' && (await studentAssignments(ctx,seasonId)).length === 1)
                s.status = 'ContentReady';
            const removedNotice = buildAssignmentNotification({ seasonId, seasonName: s.name, studentUserId: a.value.studentUserId, actorUserId: ctx.actor.userId, actorDisplayName: ctx.actor.displayName, action: 'removed', range: a.value });
            await atomic(ctx, 'season.assignment.remove', [deletion(ctx, 'assignment', a.value.id), updateSeason(), store.insertion('notification', removedNotice.id, orgId, removedNotice, { seasonId, ownerId: a.value.studentUserId })], [guard, { kind: 'assignment', id: a.value.id, revision: a.revision }]);
        }
        else {
            const r = range(await body(request, 4096));
            await validatePackRanges(ctx, [{contentPackId:a.value.contentPackId,includes:[r],excludes:[]}]);
            if (!(await effectiveSources(ctx, seasonId)).some(u => u.contentPackId === a.value.contentPackId && contains(r, u)))
                return fail('This assignment has no available passages inside the season scope.');
            const updatedNotice = buildAssignmentNotification({ seasonId, seasonName: s.name, studentUserId: a.value.studentUserId, actorUserId: ctx.actor.userId, actorDisplayName: ctx.actor.displayName, action: 'updated', range: r });
            await atomic(ctx, 'season.assignment.correct', [store.update('assignment', a.value.id, orgId, { ...a.value, ...r }, a.revision), updateSeason(), store.insertion('notification', updatedNotice.id, orgId, updatedNotice, { seasonId, ownerId: a.value.studentUserId })], [guard, { kind: 'assignment', id: a.value.id, revision: a.revision }]);
        }
        return noContent();
    }
    if (suffix === '/coverage' && method === 'GET')
        return json(await coverage(ctx, s));
    return null;
}
