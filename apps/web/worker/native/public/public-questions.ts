import type { D1Database } from "@cloudflare/workers-types";
import type { Actor, Env } from "../types";
import { body, HttpError, json, masterAdmin, requiredString } from "../types";
import type { PbeQuestion } from "../pbe/types";
import type { PbeQuestionRecord } from "../pbe/bank";

/**
 * Curated public-set store — contract owned by Task 3 of the Combined Plan;
 * Task 16 consumes this shape and must not change it.
 *
 * A bank question enters the public set ONLY through an explicit
 * `isPublicSample` flag set by a master-admin action on a specific bank
 * question (see handlePublicQuestionFlag). The served shape is exactly
 * { id, book, chapter, citation, questionText, acceptedAnswerText }.
 * The bank's `evidence` field (full NKJV verse text) is never part of the
 * served shape, is stripped here server-side, and is never stored in the
 * PublicQuestions table at all — so no guest or public route can serialise
 * it, even by accident.
 */
export interface PublicQuestion {
  id: string;
  book: string;
  chapter: number;
  citation: string;
  questionText: string;
  acceptedAnswerText: string;
}

export interface PublicSampleMeta { book: string; chapter: number; citation: string }

/** A "short phrase": at most this many words / characters. An accepted
 *  answer that is a verbatim quotation of the bank evidence AND longer than
 *  a short phrase is a long NKJV quotation and is never served. */
export const SHORT_PHRASE_MAX_WORDS = 10;
export const SHORT_PHRASE_MAX_CHARS = 80;

const normalize = (value: string) => value.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const wordCount = (value: string) => value.split(/\s+/).filter(Boolean).length;

export function isLongVerbatimQuotation(answer: string, evidence: string): boolean {
  const long = wordCount(answer) > SHORT_PHRASE_MAX_WORDS || answer.length > SHORT_PHRASE_MAX_CHARS;
  if (!long) return false;
  return normalize(evidence).includes(normalize(answer));
}

/**
 * Eligibility/mapping rule (MJ-2), enforced on the flagging action AND on
 * this store's write path: only single-part ShortAnswer bank questions are
 * eligible. questionText = prompt; acceptedAnswerText =
 * parts[0].acceptedAnswers[0]. Multi-part questions and the List /
 * ExactWords / TrueFalse kinds are ineligible and are never flattened into
 * the guest shape.
 */
export function toPublicSample(question: PbeQuestion, meta: PublicSampleMeta): PublicQuestion {
  if (question.kind !== "ShortAnswer") {
    throw new HttpError(400, "Only ShortAnswer questions can be flagged as public samples.");
  }
  if (!Array.isArray(question.parts) || question.parts.length !== 1) {
    throw new HttpError(400, "Only single-part questions can be flagged as public samples.");
  }
  const answer = question.parts[0]?.acceptedAnswers?.[0];
  if (typeof answer !== "string" || !answer.trim()) {
    throw new HttpError(400, "The question has no accepted answer to serve.");
  }
  if (isLongVerbatimQuotation(answer.trim(), question.evidence ?? "")) {
    throw new HttpError(400, "The accepted answer is a verbatim quotation longer than a short phrase and cannot be served to guests.");
  }
  if (typeof meta.book !== "string" || !meta.book.trim() || meta.book.length > 100) throw new HttpError(400, "A book name of at most 100 characters is required.");
  if (!Number.isInteger(meta.chapter) || meta.chapter < 1 || meta.chapter > 200) throw new HttpError(400, "Chapter must be a whole number between 1 and 200.");
  if (typeof meta.citation !== "string" || !meta.citation.trim() || meta.citation.length > 200) throw new HttpError(400, "A citation of at most 200 characters is required.");
  return {
    id: question.id,
    book: meta.book.trim(),
    chapter: meta.chapter,
    citation: meta.citation.trim(),
    questionText: question.prompt,
    acceptedAnswerText: answer.trim(),
  };
}

interface PublicRow { id: string; book: string; chapter: number; citation: string; question_text: string; accepted_answer_text: string }
const served = (row: PublicRow): PublicQuestion => ({
  id: row.id, book: row.book, chapter: row.chapter, citation: row.citation,
  questionText: row.question_text, acceptedAnswerText: row.accepted_answer_text,
});
const SERVED_COLUMNS = "id,book,chapter,citation,question_text,accepted_answer_text";

/** The store write path. Re-validates eligibility server-side; stores ONLY
 *  the served fields plus provenance — never the bank evidence. */
export async function flagPublicSample(db: D1Database, question: PbeQuestion, meta: PublicSampleMeta, flaggedBy: string): Promise<PublicQuestion> {
  const sample = toPublicSample(question, meta);
  await db.prepare(
    "INSERT INTO PublicQuestions(id,bank_question_id,book,chapter,citation,question_text,accepted_answer_text,flagged_by,created_at) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET book=excluded.book,chapter=excluded.chapter,citation=excluded.citation,question_text=excluded.question_text,accepted_answer_text=excluded.accepted_answer_text,flagged_by=excluded.flagged_by",
  ).bind(sample.id, question.id, sample.book, sample.chapter, sample.citation, sample.questionText, sample.acceptedAnswerText, flaggedBy, Date.now()).run();
  return sample;
}

export async function listPublicSamples(db: D1Database, limit = 50): Promise<PublicQuestion[]> {
  const rows = await db.prepare(`SELECT ${SERVED_COLUMNS} FROM PublicQuestions ORDER BY created_at,id LIMIT ?`)
    .bind(Math.min(Math.max(limit, 1), 50)).all<PublicRow>();
  return rows.results.map(served);
}

export async function getPublicSample(db: D1Database, id: string): Promise<PublicQuestion | null> {
  const row = await db.prepare(`SELECT ${SERVED_COLUMNS} FROM PublicQuestions WHERE id=?`).bind(id).first<PublicRow>();
  return row ? served(row) : null;
}

/**
 * Book-scoped read for the public sample pages (Task 16). Same table, same
 * served shape as listPublicSamples — a read-path addition, not a contract
 * change. Earliest-flagged first, capped at the page size.
 */
export async function listPublicSamplesByBook(db: D1Database, book: string, limit = 5): Promise<PublicQuestion[]> {
  const rows = await db.prepare(`SELECT ${SERVED_COLUMNS} FROM PublicQuestions WHERE book=? ORDER BY created_at,id LIMIT ?`)
    .bind(book, Math.min(Math.max(limit, 1), 5)).all<PublicRow>();
  return rows.results.map(served);
}

/**
 * Season -> book-slug -> canonical display name allowlist for the public
 * sample pages. Mirrors the client map in
 * src/features/marketing/sampleBooks.ts; a test on each side pins the
 * identical list. The season segment is validation-only: the store has no
 * season dimension, so data is scoped by book alone (Task 3 contract).
 */
export const PUBLIC_SAMPLE_SEASONS: Record<string, Record<string, string>> = {
  "pbe-2027": {
    "mark": "Mark",
    "1-peter": "1 Peter",
    "2-peter": "2 Peter",
    "1-john": "1 John",
    "2-john": "2 John",
    "3-john": "3 John",
  },
};

/**
 * Prototype-safe allowlist lookup. A plain `MAP[season]?.[slug]` read
 * resolves inherited Object.prototype members for keys like "__proto__"
 * or "toString" — truthy non-strings that would slip past the 404 guard
 * and reach the store read. Both levels are therefore checked with
 * Object.hasOwn and the result must be a string.
 */
export function sampleBookName(season: string, bookSlug: string): string | undefined {
  if (!Object.hasOwn(PUBLIC_SAMPLE_SEASONS, season)) return undefined;
  const books = PUBLIC_SAMPLE_SEASONS[season];
  if (!Object.hasOwn(books, bookSlug)) return undefined;
  const name = books[bookSlug];
  return typeof name === "string" ? name : undefined;
}

/**
 * The public sample-pages route: GET /api/v1/public/samples?season=<slug>&book=<slug>
 * Unauthenticated by design (dispatched before authenticate(), alongside the
 * guest surface). Reads ONLY the PublicQuestions table — bank records and
 * student data are unreachable from here, and the served shape has no
 * evidence field by construction. The slug is translated to the canonical
 * display name before the read; the book column holds display names.
 */
export async function handlePublicSamples(request: Request, env: Env): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/v1/public/samples") return null;
  if (request.method !== "GET") throw new HttpError(404, "Route not found.");
  const season = url.searchParams.get("season") ?? "";
  const bookSlug = url.searchParams.get("book") ?? "";
  const book = sampleBookName(season, bookSlug);
  if (!book) throw new HttpError(404, "Sample page not found.");
  const samples = await listPublicSamplesByBook(env.DB, book);
  return new Response(JSON.stringify({ season, book, samples }), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=300" },
  });
}

/**
 * Seed set (≤10). If no questions have been flagged yet, the guest quest
 * ships with these synthetic fixture bank questions, each flagged through
 * the same eligibility path (flagPublicSample → toPublicSample) as a real
 * master-admin flag. Their bank `evidence` fields are synthetic fixture
 * text carrying the SEED-EVIDENCE marker — never real NKJV text, and never
 * served (evidence is stripped by the store contract).
 */
const seedQuestion = (id: string, reference: string, prompt: string, answer: string): PbeQuestion => ({
  schemaVersion: 2,
  id,
  version: 1,
  contentPackId: "seed-public-samples",
  sourceUnitId: "seed-source",
  sourceUnitIds: ["seed-source"],
  sourceKind: "Scripture",
  reference,
  evidence: `SEED-EVIDENCE synthetic fixture text for ${reference}.`,
  kind: "ShortAnswer",
  prompt,
  ordered: false,
  parts: [{ targetId: "seed-target", acceptedAnswers: [answer], points: 2 }],
});
export const SEED_PUBLIC_SAMPLES: Array<{ question: PbeQuestion; meta: PublicSampleMeta }> = [
  { question: seedQuestion("seed-daniel-1-8", "Daniel 1:8", "What did Daniel purpose in his heart?", "Not to defile himself"), meta: { book: "Daniel", chapter: 1, citation: "Daniel 1:8" } },
  { question: seedQuestion("seed-daniel-1-15", "Daniel 1:15", "How did Daniel and his friends look after ten days on vegetables and water?", "Healthier and better nourished"), meta: { book: "Daniel", chapter: 1, citation: "Daniel 1:15" } },
  { question: seedQuestion("seed-daniel-1-17", "Daniel 1:17", "What did God give the four young men?", "Knowledge and understanding"), meta: { book: "Daniel", chapter: 1, citation: "Daniel 1:17" } },
  { question: seedQuestion("seed-daniel-2-19", "Daniel 2:19", "How was Nebuchadnezzar's dream mystery revealed to Daniel?", "In a night vision"), meta: { book: "Daniel", chapter: 2, citation: "Daniel 2:19" } },
  { question: seedQuestion("seed-daniel-3-17", "Daniel 3:17", "Who did Shadrach, Meshach, and Abednego say was able to deliver them from the furnace?", "Our God"), meta: { book: "Daniel", chapter: 3, citation: "Daniel 3:17" } },
  { question: seedQuestion("seed-daniel-6-22", "Daniel 6:22", "Why were the lions unable to hurt Daniel?", "God sent His angel and shut their mouths"), meta: { book: "Daniel", chapter: 6, citation: "Daniel 6:22" } },
];

export async function ensureSeeded(db: D1Database): Promise<void> {
  const count = await db.prepare("SELECT COUNT(*) AS n FROM PublicQuestions").first<{ n: number }>();
  if ((count?.n ?? 0) > 0) return;
  for (const seed of SEED_PUBLIC_SAMPLES) {
    await flagPublicSample(db, seed.question, seed.meta, "seed:task-3");
  }
}

/**
 * The master-admin flagging action: POST /api/v1/admin/public-questions/flag
 * Body: { orgId, seasonId, questionId, book, chapter, citation }.
 * The bank question is loaded server-side from the stored bank record —
 * question text submitted by the client is never trusted or stored. Only
 * published bank questions can be flagged.
 */
export async function handlePublicQuestionFlag(request: Request, env: Env, actor: Actor): Promise<Response | null> {
  const path = new URL(request.url).pathname;
  if (path !== "/api/v1/admin/public-questions/flag") return null;
  if (request.method !== "POST") throw new HttpError(404, "Route not found.");
  masterAdmin(actor);
  const input = await body<{ orgId?: unknown; seasonId?: unknown; questionId?: unknown; book?: unknown; chapter?: unknown; citation?: unknown }>(request, 4096);
  const orgId = requiredString(input.orgId, "Organization", 64);
  const seasonId = requiredString(input.seasonId, "Season", 64);
  const questionId = requiredString(input.questionId, "Question", 64);
  const meta: PublicSampleMeta = {
    book: requiredString(input.book, "Book", 100),
    chapter: typeof input.chapter === "number" ? input.chapter : Number.NaN,
    citation: requiredString(input.citation, "Citation", 200),
  };
  const row = await env.DB.prepare("SELECT data FROM Records WHERE kind='pbe-question-head' AND id=? AND org_id=? AND season_id=?")
    .bind(questionId, orgId, seasonId).first<{ data: string }>();
  if (!row) throw new HttpError(404, "Bank question not found.");
  const record = JSON.parse(row.data) as PbeQuestionRecord;
  if (!record.published) throw new HttpError(400, "Only a published bank question can be flagged as a public sample.");
  if (record.question?.id !== questionId) throw new HttpError(400, "Bank question record does not match the requested question.");
  const sample = await flagPublicSample(env.DB, record.question, meta, actor.userId);
  return json(sample, 201);
}
