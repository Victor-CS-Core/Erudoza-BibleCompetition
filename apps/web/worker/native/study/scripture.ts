import { effectiveSources, memberId, requireLearner } from "../application/model";
import type { Season } from "../application/model";
import type { RequestContext } from "../types";
import { HttpError, json } from "../types";
import { trainingNow } from "../training/clock";
import type { Session } from "./routes";

/**
 * Server-side assistance stamp: serving the full assigned scope while a Memory
 * session is live is assistance for that session, so stamp every in-progress
 * Memory session of this caller for this season (PBE sessions are a different
 * record kind and are never stamped here). Best-effort by design — the write
 * is guarded, retried once on a revision conflict, and must never fail the
 * scripture response; a missed stamp is an honesty gap of one read, not an
 * availability bug.
 */
async function stampAssistance(ctx: RequestContext, seasonId: string): Promise<void> {
  try {
    const sessions = await ctx.store.list<Session>("session", ctx.orgId, { seasonId, ownerId: ctx.actor.userId, limit: 5000 });
    const stamp = Date.parse(trainingNow());
    for (const listed of sessions) {
      if (!["Created", "Active"].includes(listed.status) || listed.assistedAtMs != null) continue;
      for (let tries = 0; tries < 2; tries++) {
        try {
          const stored = await ctx.store.get<Session>("session", listed.id, ctx.orgId);
          if (!stored || stored.value.assistedAtMs != null || !["Created", "Active"].includes(stored.value.status)) break;
          await ctx.store.put("session", listed.id, ctx.orgId, { ...stored.value, assistedAtMs: stamp }, stored.revision);
          break;
        } catch {
          // One retry on a revision conflict, then give up silently.
        }
      }
    }
  } catch {
    // Best-effort: never fail the scripture response over a stamp write.
  }
}

/** Reuse the activity scope so reading cannot reveal unassigned or excluded verses. */
export async function handleScripture(ctx: RequestContext): Promise<Response | null> {
  const match = ctx.path.match(/^\/api\/v1\/study\/seasons\/([a-f0-9-]{36})\/scripture$/i);
  if (!match || ctx.request.method !== "GET") return null;
  await requireLearner(ctx);
  const seasonId = match[1].toLowerCase();
  const season = await ctx.store.get<Season>("season", seasonId, ctx.orgId);
  const member = await ctx.store.get("membership", memberId(seasonId, ctx.actor.userId), ctx.orgId);
  if (!season || !member) throw new HttpError(404, "Assigned season was not found.");
  if (season.value.status !== "Active") throw new HttpError(400, "The season must be active for study.");
  const sources = await effectiveSources(ctx, seasonId, ctx.actor.userId);
  if (sources.length > 5000) throw new HttpError(413, "This reading scope is too large. Ask your coach to narrow the assigned passages.");
  await stampAssistance(ctx, seasonId);
  return json({ seasonId, verses: sources.map(source => ({
    id: source.id,
    citation: source.citation,
    bookKey: source.bookKey,
    chapter: source.chapter,
    verse: source.verse,
    ordinal: source.ordinal,
    canonicalText: source.canonicalText,
  })) });
}
