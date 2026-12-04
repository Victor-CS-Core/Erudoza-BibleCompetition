import type { RequestContext } from '../types';
import { HttpError } from '../types';
import { student, students } from './model';
import { resolvePreference, type DayRecord, type PreferenceRecord } from '../training/store';
import { levelForXp, XP_VALUES, type XpRecord } from '../training/xp';
import { bestStreak, creditedDates, streakStatus } from '../training/streak';
import { trainingScope } from '../training/query';
import { kid } from '../training/store';
import { isScoredMasteryVersion } from '../study/engine';
import type { Mastery } from '../study/routes';
import { addDays, resolveTrainingCalendar } from '../training/calendar';
import { trainingNow } from '../training/clock';
import { honorCatalog } from '../mastery/catalog';
import type { HonorUnlock } from '../mastery/catalog';
import { questWeek } from '../training/quests';
import { ROOM_STORAGE_FORMAT } from '../practice/room-storage';
import type { AwardRecord } from '../training/store';
import type { Session } from '../study/routes';
import type { PbeSession } from '../pbe/sessions';

async function listAll<T extends { id: string }>(ctx: RequestContext, kind: string, scope: { seasonId?: string; ownerId?: string } = {}) {
  const result: T[] = []; let after: string | undefined;
  for (;;) { const page = await ctx.store.list<T>(kind, ctx.orgId, { ...scope, after, limit: 5000 }); result.push(...page); if (page.length < 5000) return result; after = page.at(-1)!.id; }
}

const learnerCtx = (ctx: RequestContext, userId: string): RequestContext =>
  ({ ...ctx, actor: { ...ctx.actor, userId, kind: 'Student', role: 'Student' } });

export interface EngagementRow {
  studentId: string;
  name: string;
  streak: number;
  xpThisWeek: number;
  practiceDaysThisWeek: number;
  lastActiveAtUtc: string | null;
  level: number;
  levelName: string;
  honorsEarned: number;
  quests: { completedThisWeek: number; totalThisWeek: number; rate: number };
}

/** Coach/admin-only engagement overview: one row per student. No writes.
 *  The per-student reads are batched (one preferences getMany, one xp getMany,
 *  one honors GROUP BY) and the remaining per-student work runs in parallel
 *  instead of sequentially, so the round-trip count no longer grows 5x with
 *  the roster size. */
export async function engagementOverview(ctx: RequestContext): Promise<EngagementRow[]> {
  const now = trainingNow();
  const list = await students(ctx);
  if (!list.length) return [];
  const userIds = list.map(s => s.userId);
  const [prefRows, xpRows, honorCounts] = await Promise.all([
    ctx.store.getMany<PreferenceRecord>('training-preferences', userIds.map(id => `${ctx.orgId}:${id}`), ctx.orgId),
    ctx.store.getMany<XpRecord>('training-xp', userIds.map(id => `${ctx.orgId}:${id}`), ctx.orgId),
    ctx.env.DB.prepare(`SELECT owner_id AS userId, count(*) AS n FROM Records WHERE kind='mastery-honor' AND org_id=? AND owner_id IN (SELECT value FROM json_each(?)) GROUP BY owner_id`).bind(ctx.orgId, JSON.stringify(userIds)).all<{ userId: string; n: number }>(),
  ]);
  const prefById = new Map(prefRows.map(r => [r.value.id, r]));
  const xpById = new Map(xpRows.map(r => [r.value.id, r]));
  const honorsByUser = new Map(honorCounts.results.map(r => [r.userId, r.n]));
  return Promise.all(list.map(async (s) => {
    const learner = learnerCtx(ctx, s.userId);
    const pref = prefById.get(`${ctx.orgId}:${s.userId}`) ?? null;
    const resolved = resolvePreference(learner, pref, now);
    const calendar = resolveTrainingCalendar(now, resolved);
    const [credited, quests] = await Promise.all([
      creditedDates(learner),
      questWeek(learner, calendar.weekStartLocalDate),
    ]);
    // "This week" is the learner's calendar week (Mon–Sun, their zone) — the
    // same window questWeek below and the leaderboard use. A trailing 7-day
    // window disagreed with both (e.g. Sun+Mon XP counted 100 vs the board's 50).
    const weekDays = Array.from({ length: 7 }, (_, i) => addDays(calendar.weekStartLocalDate, i));
    const xpRec = xpById.get(`${ctx.orgId}:${s.userId}`)?.value ?? null;
    const xpThisWeek = weekDays.reduce((n, d) => n + (xpRec?.xpByDay[d] ?? 0), 0);
    const level = levelForXp(xpRec?.totalXp ?? 0);
    return {
      studentId: s.userId,
      name: s.displayName,
      // streakStatus, not raw streakCount: anchored at an uncredited today,
      // streakCount returns 0 for a paused streak the student still sees as
      // preserved (Mon–Wed credited, Fri view: 0 here vs 3 on the student's HQ).
      streak: streakStatus(credited, calendar.localDate).current,
      xpThisWeek,
      practiceDaysThisWeek: weekDays.filter(d => credited.has(d)).length,
      lastActiveAtUtc: pref?.value.lastEventAtUtc ?? null,
      level: level.level,
      levelName: level.levelName,
      honorsEarned: honorsByUser.get(s.userId) ?? 0,
      quests,
    };
  }));
}

export type CoachInsightStatus = 'needs-help' | 'ready' | 'on-track';
export type CoachInsightReason = 'not-started' | 'review-overdue' | 'fading' | 'behind' | null;

export interface CoachInsightInputs {
  /** Counted attempts this season: the coverage payload's attemptCount definition
   *  (kind='attempt' Records for org + season, legacy duplicates excluded). */
  attemptCount: number;
  reviewDueCount: number;
  /** Whole days past the oldest due item's reviewDueAt; null when nothing is due. */
  oldestDueAgeDays: number | null;
  /** bestStreak() over credited day records — NOT season-scoped (accepted approximation). */
  bestStreak: number;
  lastPracticeAtUtc: string | null;
  eligibleVerseCount: number;
  masteredCount: number;
  seasonStartDate: string | null;
  seasonTargetDate: string | null;
  nowMs: number;
}

export interface CoachInsightClassification {
  status: CoachInsightStatus;
  reason: CoachInsightReason;
  /** 1–4 for Needs-help rules (ordering), null otherwise. */
  ruleOrder: number | null;
  masteryPercent: number | null;
  noScopeNote: string | null;
}

const FOUR_DAYS_MS = 4 * 86400000;
export const NO_SCOPE_NOTE = 'No assigned verses yet — add a passage to start this quest.';

/** The Ready / Needs-help rule (Combined Plan Task 4): first matching rule wins.
 *  1 Not started → Needs help · 2 Review overdue (oldest due ≥3 days) → Needs help ·
 *  3 Fading (best streak ≥3, no counted practice in the last 4 days) → Needs help ·
 *  4 Behind (mastery <50% and the season is past its calendar midpoint) → Needs help ·
 *  5 otherwise Ready, which requires mastery ≥50%, nothing due, practice within 4 days.
 *  Matching no Needs-help rule but failing a Ready condition is On track (neutral).
 *  A student with counted attempts but 0 eligible verses is On track with a
 *  no-scope note — excluded from Needs help, never Ready. */
export function classifyCoachInsight(input: CoachInsightInputs): CoachInsightClassification {
  const masteryPercent = input.eligibleVerseCount > 0 ? (input.masteredCount / input.eligibleVerseCount) * 100 : null;
  const practicedWithin4Days = input.lastPracticeAtUtc != null && input.nowMs - Date.parse(input.lastPracticeAtUtc) < FOUR_DAYS_MS;
  const done = (status: CoachInsightStatus, reason: CoachInsightReason, ruleOrder: number | null, noScopeNote: string | null = null): CoachInsightClassification => ({ status, reason, ruleOrder, masteryPercent, noScopeNote });
  if (input.attemptCount === 0) return done('needs-help', 'not-started', 1);
  if (input.eligibleVerseCount === 0) return done('on-track', null, null, NO_SCOPE_NOTE);
  if (input.reviewDueCount > 0 && input.oldestDueAgeDays != null && input.oldestDueAgeDays >= 3) return done('needs-help', 'review-overdue', 2);
  if (input.bestStreak >= 3 && !practicedWithin4Days) return done('needs-help', 'fading', 3);
  const midpointMs = input.seasonStartDate && input.seasonTargetDate
    ? (Date.parse(`${input.seasonStartDate}T00:00:00Z`) + Date.parse(`${input.seasonTargetDate}T00:00:00Z`)) / 2
    : null;
  if (masteryPercent != null && masteryPercent < 50 && midpointMs != null && input.nowMs > midpointMs) return done('needs-help', 'behind', 4);
  if (masteryPercent != null && masteryPercent >= 50 && input.reviewDueCount === 0 && practicedWithin4Days) return done('ready', null, null);
  return done('on-track', null, null);
}

export interface CoachInsightRow extends EngagementRow {
  seasonId: string | null;
  seasonName: string | null;
  status: CoachInsightStatus;
  reason: CoachInsightReason;
  reasonLabel: string | null;
  eligibleVerseCount: number;
  masteredCount: number;
  masteryPercent: number | null;
  reviewDueCount: number;
  oldestDueAgeDays: number | null;
  attemptCount: number;
  bestStreak: number;
  daysSinceLastPractice: number | null;
  noScopeNote: string | null;
}

const REASON_LABELS: Record<Exclude<CoachInsightReason, null>, string> = {
  'not-started': 'Not started yet',
  'review-overdue': 'Review overdue',
  'fading': 'Fading — streak at risk',
  'behind': 'Behind on mastery',
};

/** Coach/admin-only Coach Insights classification: one row per student, with
 *  the Ready / Needs-help verdict computed here (never client-side). Per
 *  student the current season comes from trainingScope(learner, null) — no
 *  season id is taken from the client — and counted attempts use exactly the
 *  coverage payload's SQL definition. Rows are ordered Needs help first (by
 *  rule precedence, then days-since-last-practice descending), then Ready,
 *  then On track. No writes. */
export async function coachInsights(ctx: RequestContext): Promise<CoachInsightRow[]> {
  const engagement = await engagementOverview(ctx);
  const nowMs = Date.parse(trainingNow());
  const rows = await Promise.all(engagement.map(async (row) => {
    const learner = learnerCtx(ctx, row.studentId);
    const scope = await trainingScope(learner, null);
    const season = scope.season;
    let attemptCount = 0;
    if (season) {
      attemptCount = (await ctx.env.DB.prepare("SELECT count(*) AS n FROM Records INDEXED BY Records_scope WHERE kind='attempt' AND org_id=? AND season_id=? AND owner_id=? AND coalesce(json_extract(data,'$.isLegacyDuplicate'),0)=0").bind(ctx.orgId, season.id, row.studentId).first<{ n: number }>())?.n ?? 0;
    }
    const requiredIds = new Set<string>();
    for (const source of scope.requiredSources) { requiredIds.add(source.id); requiredIds.add(kid(source)); }
    const masteryRows = season ? await ctx.store.list<Mastery>('mastery', ctx.orgId, { seasonId: season.id, ownerId: row.studentId }) : [];
    const relevant = masteryRows.filter(m => requiredIds.has(m.sourceUnitId) || requiredIds.has(m.knowledgeUnitId));
    const masteredUnits = new Set(relevant.filter(m => m.level === 'Mastered' && isScoredMasteryVersion(m.algorithmVersion)).map(m => m.knowledgeUnitId));
    const due = relevant.filter(m => m.reviewDueAt && Date.parse(m.reviewDueAt) <= nowMs);
    const oldestDueAgeDays = due.length ? Math.floor((nowMs - Math.min(...due.map(m => Date.parse(m.reviewDueAt)))) / 86400000) : null;
    const credited = await creditedDates(learner);
    const classification = classifyCoachInsight({
      attemptCount,
      reviewDueCount: new Set(due.map(m => m.knowledgeUnitId)).size,
      oldestDueAgeDays,
      bestStreak: bestStreak(credited),
      lastPracticeAtUtc: row.lastActiveAtUtc,
      eligibleVerseCount: scope.requiredSources.length,
      masteredCount: masteredUnits.size,
      seasonStartDate: season?.startDate ?? null,
      seasonTargetDate: season?.targetCompetitionDate ?? null,
      nowMs,
    });
    return {
      ...row,
      seasonId: season?.id ?? null,
      seasonName: season?.name ?? null,
      status: classification.status,
      reason: classification.reason,
      reasonLabel: classification.reason ? REASON_LABELS[classification.reason] : null,
      eligibleVerseCount: scope.requiredSources.length,
      masteredCount: masteredUnits.size,
      masteryPercent: classification.masteryPercent,
      reviewDueCount: new Set(due.map(m => m.knowledgeUnitId)).size,
      oldestDueAgeDays,
      attemptCount,
      bestStreak: bestStreak(credited),
      daysSinceLastPractice: row.lastActiveAtUtc ? Math.floor((nowMs - Date.parse(row.lastActiveAtUtc)) / 86400000) : null,
      noScopeNote: classification.noScopeNote,
      ruleOrder: classification.ruleOrder,
    };
  }));
  const statusRank = { 'needs-help': 0, 'ready': 1, 'on-track': 2 } as const;
  return rows
    .sort((a, b) => statusRank[a.status] - statusRank[b.status]
      || (a.ruleOrder ?? 99) - (b.ruleOrder ?? 99)
      || (b.daysSinceLastPractice ?? Number.POSITIVE_INFINITY) - (a.daysSinceLastPractice ?? Number.POSITIVE_INFINITY)
      || a.name.localeCompare(b.name))
    .map(({ ruleOrder, ...row }) => { void ruleOrder; return row; });
}

/** Room-completion hook participation record (written by another agent's hook; may be absent). */
export interface RoomParticipation {
  roomId: string;
  userId: string;
  seasonId: string;
  format: string;
  simulation?: { version?: number } | null;
  completedAtUtc: string;
  questionsAnswered: number;
  xpAwarded: number;
  dayCredited: boolean;
  questsCompleted: string[];
}

/** The match-history fields needed for the coach room surfaces. Both the new
 *  storage envelope (`data.summary`) and legacy raw-Room records (`data`) are
 *  normalized. */
interface RoomSummaryLike {
  status?: string;
  format?: string;
  completedAt?: string | null;
  members?: { userId?: string }[];
  submissions?: { questionId?: string; scribeId?: string; deadlineDraft?: boolean }[];
}

export interface CompletedRoom {
  roomId: string;
  seasonId: string | null;
  format: 'Pbe' | 'Arcade';
  completedAtUtc: string | null;
  questionsAnswered: number;
  xpEarned: number;
  dayCredited: boolean;
}

/**
 * Completed team rooms for one student, newest first. Participation is read
 * from the room-completion hook's `room-participation` record when present;
 * for older rooms (or when the hook hasn't written one) participation is
 * derived from the match JSON submissions (scribeId === userId, non-draft)
 * and XP is treated as 0. No writes.
 */
export async function completedRooms(ctx: RequestContext, userId: string): Promise<CompletedRoom[]> {
  // Only completed rooms are ever used; filter in SQL so abandoned/lobby
  // match blobs are never downloaded. Both the new storage envelope
  // (data.summary) and legacy raw records (data root) are covered.
  const rows = await ctx.env.DB.prepare(
    `SELECT id, season_id, data FROM Records INDEXED BY Records_scope WHERE kind='match' AND org_id=? AND (json_extract(data,'$.summary.status')='Completed' OR json_extract(data,'$.status')='Completed') LIMIT 5001`
  ).bind(ctx.orgId).all<{ id: string; season_id: string | null; data: string }>();
  // Pilot query limit, matching store.list: never silently truncate a coach's history.
  if (rows.results.length > 5000) throw new HttpError(413, "This collection exceeds the pilot query limit. Use a narrower scope or paginated export.");
  const picked: { roomId: string; seasonId: string | null; summary: RoomSummaryLike }[] = [];
  for (const row of rows.results) {
    let summary: RoomSummaryLike | null = null;
    try {
      const raw = JSON.parse(row.data) as RoomSummaryLike & { format?: string; summary?: RoomSummaryLike };
      summary = raw.format === ROOM_STORAGE_FORMAT ? (raw.summary ?? null) : raw;
    } catch { summary = null; }
    if (!summary || summary.status !== 'Completed') continue;
    if (!summary.members?.some(m => m.userId === userId)) continue;
    picked.push({ roomId: row.id, seasonId: row.season_id, summary });
  }
  const participations = await ctx.store.getMany<RoomParticipation>('room-participation', picked.map(r => `${r.roomId}:${userId}`), ctx.orgId);
  const byRoom = new Map(participations.map(p => [p.value.roomId, p.value]));
  return picked.map(({ roomId, seasonId, summary }) => {
    const part = byRoom.get(roomId);
    const scribeQuestionIds = new Set(
      (summary.submissions ?? []).filter(s => s.scribeId === userId && !s.deadlineDraft).map(s => s.questionId).filter((q): q is string => !!q)
    );
    return {
      roomId,
      seasonId,
      format: summary.format === 'Pbe' ? 'Pbe' as const : 'Arcade' as const,
      completedAtUtc: summary.completedAt ?? null,
      questionsAnswered: part?.questionsAnswered ?? scribeQuestionIds.size,
      xpEarned: part?.xpAwarded ?? 0,
      dayCredited: part?.dayCredited ?? false,
    };
  }).sort((a, b) => (b.completedAtUtc ?? '').localeCompare(a.completedAtUtc ?? ''));
}

export interface SessionHistoryEntry {
  sessionId: string;
  format: 'Memory' | 'Pbe' | 'Room';
  mode: string;
  completedAtUtc: string | null;
  attempted: number;
  correct: number | null;
  xpEarned: number;
  /** Present only when format === 'Room'. */
  roomId?: string;
  teamFormat?: 'Pbe' | 'Arcade';
}

/** Coach/admin-only paginated session history for one student. No writes. */
export async function studentSessionHistory(ctx: RequestContext, studentId: string, before?: string, limit = 30): Promise<{ sessions: SessionHistoryEntry[]; nextBefore: string | null }> {
  const s = await student(ctx, studentId);
  const learner = learnerCtx(ctx, s.userId);
  const sessions = await listAll<Session>(learner, 'session', { ownerId: s.userId });
  const pbeSessions = await listAll<PbeSession>(learner, 'pbe-session', { ownerId: s.userId });
  const rooms = await completedRooms(learner, s.userId);
  const all: SessionHistoryEntry[] = [
    ...sessions.filter(x => x.status === 'Completed').map(x => ({
      sessionId: x.id, format: 'Memory' as const, mode: x.mode, completedAtUtc: x.completedAtUtc ?? null,
      attempted: x.recap?.attempted ?? x.attempts.length, correct: x.recap?.correct ?? null, xpEarned: x.training?.xpEarned ?? 0,
    })),
    ...pbeSessions.filter(x => x.status === 'Completed').map(x => ({
      sessionId: x.id, format: 'Pbe' as const, mode: x.mode, completedAtUtc: x.completedAtUtc ?? null,
      attempted: x.attempts.length, correct: null as number | null, xpEarned: x.xpEarned ?? 0,
    })),
    ...rooms.map(r => ({
      sessionId: r.roomId, format: 'Room' as const, mode: `Team ${r.format === 'Pbe' ? 'PBE' : 'Arcade'}`,
      roomId: r.roomId, teamFormat: r.format, completedAtUtc: r.completedAtUtc,
      attempted: r.questionsAnswered, correct: null as number | null, xpEarned: r.xpEarned,
    })),
  ].sort((a, b) => (b.completedAtUtc ?? '').localeCompare(a.completedAtUtc ?? ''));
  const lim = Math.min(Math.max(limit || 30, 1), 100);
  const filtered = before ? all.filter(x => (x.completedAtUtc ?? '') < before) : all;
  const page = filtered.slice(0, lim);
  return { sessions: page, nextBefore: filtered.length > lim ? page.at(-1)?.completedAtUtc ?? null : null };
}

export const csvCell = (v: string | number | null | undefined) => {
  let s = String(v ?? '');
  // Formula-injection hardening: a cell starting with =, +, -, @ or a tab is
  // prefixed with an apostrophe so spreadsheet apps treat it as text, never a
  // formula (defense in depth — today's columns carry no free text).
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

/** Coach/admin-only CSV export of a student's full gamification history. No writes. */
export async function studentExportCsv(ctx: RequestContext, studentId: string): Promise<string> {
  const s = await student(ctx, studentId);
  const learner = learnerCtx(ctx, s.userId);
  const days = await listAll<DayRecord>(learner, 'training-day', { ownerId: s.userId });
  const sessions = await listAll<Session>(learner, 'session', { ownerId: s.userId });
  const pbeSessions = await listAll<PbeSession>(learner, 'pbe-session', { ownerId: s.userId });
  const honors = await listAll<HonorUnlock>(learner, 'mastery-honor', { ownerId: s.userId });
  const badges = await listAll<AwardRecord>(learner, 'solo-badge-award', { ownerId: s.userId });
  const honorTitles = new Map(honorCatalog.map(h => [h.key, h.title]));
  const dayBySession = new Map(days.filter(d => d.credited).map(d => [d.sessionId, d]));
  const rooms = await completedRooms(learner, s.userId);

  type Row = { date: string; type: string; mode: string; correct: string; attempted: string; xp: number; streak_day: string; achievement_earned: string };
  const rows: Row[] = [];
  for (const d of days.filter(d => d.credited))
    rows.push({ date: d.localDate, type: 'credited_day', mode: '', correct: '', attempted: '', xp: XP_VALUES.dayCredited, streak_day: 'true', achievement_earned: '' });
  for (const x of sessions.filter(x => x.status === 'Completed'))
    rows.push({ date: (x.completedAtUtc ?? '').slice(0, 10), type: 'session', mode: `Memory ${x.mode}`, correct: String(x.recap?.correct ?? ''), attempted: String(x.recap?.attempted ?? x.attempts.length), xp: x.training?.xpEarned ?? 0, streak_day: dayBySession.has(x.id) ? 'true' : '', achievement_earned: '' });
  for (const x of pbeSessions.filter(x => x.status === 'Completed'))
    rows.push({ date: (x.completedAtUtc ?? '').slice(0, 10), type: 'session', mode: `PBE ${x.mode}`, correct: '', attempted: String(x.attempts.length), xp: x.xpEarned ?? 0, streak_day: dayBySession.has(x.id) ? 'true' : '', achievement_earned: '' });
  for (const r of rooms)
    rows.push({ date: (r.completedAtUtc ?? '').slice(0, 10), type: 'team_room', mode: `Team ${r.format === 'Pbe' ? 'PBE' : 'Arcade'}`, correct: '', attempted: String(r.questionsAnswered), xp: r.xpEarned, streak_day: dayBySession.has(`room:${r.roomId}`) ? 'true' : '', achievement_earned: '' });
  for (const h of honors)
    rows.push({ date: h.earnedAtUtc.slice(0, 10), type: 'achievement', mode: '', correct: '', attempted: '', xp: XP_VALUES.profileHonor, streak_day: '', achievement_earned: honorTitles.get(h.key) ?? h.key });
  for (const b of badges)
    rows.push({ date: b.earnedAtUtc.slice(0, 10), type: 'milestone', mode: '', correct: '', attempted: '', xp: XP_VALUES.soloMilestone, streak_day: '', achievement_earned: b.title });

  rows.sort((a, b) => b.date.localeCompare(a.date) || a.type.localeCompare(b.type));
  const header = 'date,type,mode,correct,attempted,xp,streak_day,achievement_earned';
  return [header, ...rows.map(r => [r.date, r.type, r.mode, r.correct, r.attempted, r.xp, r.streak_day, r.achievement_earned].map(csvCell).join(','))].join('\n') + '\n';
}
