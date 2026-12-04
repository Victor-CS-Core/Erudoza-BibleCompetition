import type { Env } from "../types";
import { HttpError, json } from "../types";
import { sha256 } from "../auth";
import { budget } from "../onboarding/limits";
import { clientIp } from "../onboarding/shared";
import { ensureSeeded, getPublicSample, listPublicSamples } from "../public/public-questions";
import { buildDemoSampler } from "./demo-sampler";

/**
 * Bounded guest sessions (Task 3, Combined Plan). A guest gets the curated
 * public sample question set from ../public/public-questions, plus (Task
 * 3B) the activity sampler in ./demo-sampler — five study cards generated
 * from a labelled public-domain KJV demo passage. There is deliberately NO
 * NKJV passage, Memory, or bank verse-text response shape on any guest
 * route, and no write route at all — guests write no progress, no XP,
 * nothing. A guest code is NOT an
 * account session: it lives in GuestSessions (hash only), never in the
 * Sessions table, so the account `authenticate()` rejects it everywhere
 * else (org data, bank, study, team rooms, leaderboard, assignments).
 *
 * Issuance collects no personal information: the system issues a random
 * player code, valid 24 hours. Only its SHA-256 hash is stored.
 */
export const GUEST_TTL_MS = 24 * 3600_000;
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I/L — readable aloud in a club room

function newPlayerCode(): string {
  // Rejection sampling (accept bytes < 232 = 29*8) so every symbol is
  // equiprobable — no modulo bias in a credential.
  const out: string[] = [];
  while (out.length < 10) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 232 && out.length < 10) out.push(CODE_ALPHABET[b % CODE_ALPHABET.length]);
    }
  }
  return out.join("");
}

async function issueGuestSession(request: Request, env: Env): Promise<Response> {
  // Strict shape discipline: the issuance body must be empty or an empty
  // JSON object. A guest session never accepts personal information.
  const raw = await request.text();
  if (raw.length > 1024) throw new HttpError(413, "Request body is too large.");
  if (raw.trim()) {
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new HttpError(400, "Invalid JSON request."); }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) || Object.keys(parsed).length > 0) {
      throw new HttpError(400, "Guest sign-in needs no information — send an empty request.");
    }
  }
  // Rate discipline, reusing the onboarding budget counters: per-IP and
  // global caps so code issuance cannot be farmed.
  const now = Date.now(), hour = Math.floor(now / 3600_000), day = Math.floor(now / 86400_000);
  await budget(env, `guest:ip:${await sha256(clientIp(request))}`, hour, 20, (hour + 2) * 3600_000);
  await budget(env, "guest:global:hour", hour, 600, (hour + 2) * 3600_000);
  await budget(env, "guest:global:day", day, 5000, (day + 2) * 86400_000);
  // Bounded opportunistic cleanup of expired guest sessions.
  await env.DB.prepare("DELETE FROM GuestSessions WHERE token_hash IN (SELECT token_hash FROM GuestSessions WHERE expires_at<=? ORDER BY expires_at LIMIT 50)").bind(now).run();
  await ensureSeeded(env.DB);
  const playerCode = newPlayerCode();
  const expiresAt = now + GUEST_TTL_MS;
  // Only the hash is stored (same discipline as account Sessions): a leaked
  // table yields no usable guest codes.
  await env.DB.prepare("INSERT INTO GuestSessions(token_hash,expires_at,created_at) VALUES(?,?,?)")
    .bind(await sha256(playerCode), expiresAt, now).run();
  return json({ playerCode, expiresAt: new Date(expiresAt).toISOString() }, 201);
}

const GUEST_AUTH_FAIL_LIMIT_PER_IP_HOUR = 30;

async function chargeFailedGuestAttempt(request: Request, env: Env): Promise<void> {
  // Only FAILED attempts are charged, through the same onboarding budget
  // counters issuance uses — so a guest holding a valid code can never be
  // locked out: successful authentication costs nothing. The only real
  // failure source is mistyping, and issuance already caps one IP at 20 new
  // codes an hour, so 30 failures an hour leaves generous typo headroom
  // while code guessing (10 symbols from a 29-symbol alphabet) is throttled
  // to 30 tries an hour. When the budget trips, budget() throws 429 instead
  // of the 401 the attempt would otherwise get.
  const now = Date.now(), hour = Math.floor(now / 3600_000);
  await budget(env, `guest:auth-fail:ip:${await sha256(clientIp(request))}`, hour, GUEST_AUTH_FAIL_LIMIT_PER_IP_HOUR, (hour + 2) * 3600_000);
}

async function authenticateGuest(request: Request, env: Env): Promise<void> {
  const header = request.headers.get("authorization") ?? "";
  const code = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
  if (!code || code.length > 64) throw new HttpError(401, "A guest player code is required.");
  const hash = await sha256(code);
  const row = await env.DB.prepare("SELECT expires_at FROM GuestSessions WHERE token_hash=?")
    .bind(hash).first<{ expires_at: number }>();
  if (!row) {
    await chargeFailedGuestAttempt(request, env);
    throw new HttpError(401, "That guest code was not recognised.");
  }
  if (row.expires_at <= Date.now()) {
    await env.DB.prepare("DELETE FROM GuestSessions WHERE token_hash=?").bind(hash).run();
    await chargeFailedGuestAttempt(request, env);
    throw new HttpError(401, "That guest code has expired. Start a new guest quest.");
  }
}

export async function handleGuest(request: Request, env: Env): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (!path.startsWith("/api/v1/guest")) return null;
  if (path === "/api/v1/guest/sessions") {
    if (request.method !== "POST") throw new HttpError(404, "Route not found.");
    return issueGuestSession(request, env);
  }
  if (path === "/api/v1/guest/sampler" && request.method === "GET") {
    // Task 3B activity sampler: one card per study activity type, generated
    // from the labelled public-domain KJV demo passage (demo-sampler.ts).
    // Pure generation — this route reads no bank data and writes nothing.
    await authenticateGuest(request, env);
    return json(buildDemoSampler());
  }
  if (path === "/api/v1/guest/questions" && request.method === "GET") {
    await authenticateGuest(request, env);
    await ensureSeeded(env.DB);
    return json({ questions: await listPublicSamples(env.DB) });
  }
  const single = path.match(/^\/api\/v1\/guest\/questions\/([A-Za-z0-9-]{1,64})$/);
  if (single && request.method === "GET") {
    await authenticateGuest(request, env);
    await ensureSeeded(env.DB);
    const sample = await getPublicSample(env.DB, single[1]);
    if (!sample) throw new HttpError(404, "Sample question not found.");
    return json(sample);
  }
  // Everything else on the guest surface — writes included — does not exist.
  throw new HttpError(404, "Route not found.");
}
