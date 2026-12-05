import type { RequestContext } from '../types';
import { COSMETIC_REQUIREMENTS, SET_TWO_STYLES } from '../mastery/character';
import type { HonorUnlock } from '../mastery/catalog';
import { bestStreak, creditedDates } from './streak';
import { levelForXp, type XpRecord } from './xp';

/**
 * Gamification Phase 3 — cosmetic unlock evaluation (spec §5).
 *
 * Unlock rules (evaluated worker-side; everything not listed is free,
 * including all hair colors):
 * - background:starlight → 7-day streak (bestStreak >= 7, any season)
 * - style:<set-2> → XP level 4 (Keeper) reached
 * - sash:2 → any Team Practice Honor earned
 * - sash:3 → any Simulation Honor earned
 */

export interface CosmeticLock {
    id: string;
    requirement: string;
}

/** Pure unlock evaluation over already-fetched inputs, so callers that have
 * the honor keys in hand (e.g. selfProfile's awards query) do not have to
 * fetch the honor rows a second time. Note the input defines the semantics:
 * unlockedCosmetics passes ALL mastery-honor rows, while selfProfile passes
 * only its catalog award keys — so on the profile surface a retired,
 * non-catalog honor key no longer unlocks sash cosmetics (deliberate: the
 * profile renders the current catalog only). */
export function evaluateCosmetics(totalXp: number, honorKeys: string[], credited: Set<string>): Set<string> {
    const unlocked = new Set<string>();
    if (bestStreak(credited) >= 7) unlocked.add('background:starlight');
    if (levelForXp(totalXp).level >= 4)
        for (const s of SET_TWO_STYLES) unlocked.add(`style:${s}`);
    if (honorKeys.some(k => k.startsWith('team:'))) unlocked.add('sash:2');
    if (honorKeys.some(k => k.startsWith('simulation:'))) unlocked.add('sash:3');
    return unlocked;
}

export async function unlockedCosmetics(ctx: RequestContext): Promise<Set<string>> {
    const userId = ctx.actor.userId;
    const [xpRow, honorRows, credited] = await Promise.all([
        ctx.store.get<XpRecord>('training-xp', `${ctx.orgId}:${userId}`, ctx.orgId),
        ctx.env.DB.prepare(`SELECT data FROM Records WHERE kind='mastery-honor' AND org_id=? AND owner_id=?`).bind(ctx.orgId, userId).all<{ data: string }>(),
        creditedDates(ctx),
    ]);
    return evaluateCosmetics(xpRow?.value.totalXp ?? 0, honorRows.results.map(r => (JSON.parse(r.data) as HonorUnlock).key), credited);
}

/** Locked cosmetics with their requirement copy (for the creator UI). */
export function lockedCosmetics(unlocked: ReadonlySet<string>): CosmeticLock[] {
    return Object.entries(COSMETIC_REQUIREMENTS)
        .filter(([id]) => !unlocked.has(id))
        .map(([id, requirement]) => ({ id, requirement }));
}
