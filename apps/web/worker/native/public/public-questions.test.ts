// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createNativeTestApp, TEST_ORG } from "../test-runtime";
import { flagPublicSample, handlePublicSamples, listPublicSamples, listPublicSamplesByBook, PUBLIC_SAMPLE_SEASONS, toPublicSample } from "./public-questions";
import type { PbeQuestion } from "../pbe/types";

let app: Awaited<ReturnType<typeof createNativeTestApp>>;
beforeEach(async () => { app = await createNativeTestApp(); }, 30_000);
afterEach(async () => { await app?.runtime.dispose(); });

const SEASON = "22222222-2222-4222-8222-222222222222";
const SOURCE = "33333333-3333-4333-8333-333333333333";
const TARGET = "44444444-4444-4444-8444-444444444444";

function question(overrides: Partial<PbeQuestion> = {}): PbeQuestion {
  return {
    schemaVersion: 2,
    id: "55555555-5555-4555-8555-555555555555",
    version: 1,
    contentPackId: "66666666-6666-4666-8666-666666666666",
    sourceUnitId: SOURCE,
    sourceUnitIds: [SOURCE],
    sourceKind: "Scripture",
    reference: "Daniel 1:8",
    evidence: "But Daniel purposed in his heart that he would not defile himself with the portion of the king's meat.",
    kind: "ShortAnswer",
    prompt: "What did Daniel purpose in his heart?",
    ordered: false,
    parts: [{ targetId: TARGET, acceptedAnswers: ["Not to defile himself"], points: 2 }],
    ...overrides,
  };
}
const meta = { book: "Daniel", chapter: 1, citation: "Daniel 1:8" };

describe("guest-shape eligibility and mapping (MJ-2)", () => {
  it("maps a single-part ShortAnswer exactly: questionText = prompt, acceptedAnswerText = parts[0].acceptedAnswers[0]", () => {
    const sample = toPublicSample(question(), meta);
    expect(sample).toEqual({
      id: question().id,
      book: "Daniel",
      chapter: 1,
      citation: "Daniel 1:8",
      questionText: "What did Daniel purpose in his heart?",
      acceptedAnswerText: "Not to defile himself",
    });
    expect(Object.keys(sample).sort()).toEqual(["acceptedAnswerText", "book", "chapter", "citation", "id", "questionText"]);
    expect(JSON.stringify(sample)).not.toContain("defile himself with the portion");
    expect(JSON.stringify(sample)).not.toContain("evidence");
  });

  it("rejects a multi-part ShortAnswer question", () => {
    const multi = question({ parts: [
      { targetId: TARGET, acceptedAnswers: ["One"], points: 1 },
      { targetId: TARGET, acceptedAnswers: ["Two"], points: 1 },
    ] });
    expect(() => toPublicSample(multi, meta)).toThrow(/single-part/i);
  });

  it.each(["List", "ExactWords", "TrueFalse"] as const)("rejects the %s kind", (kind) => {
    expect(() => toPublicSample(question({ kind }), meta)).toThrow(/ShortAnswer/i);
  });

  it("rejects a question whose accepted answer is a long verbatim NKJV quotation", () => {
    const longQuote = "But Daniel purposed in his heart that he would not defile himself with the portion of the king's meat";
    const q = question({ parts: [{ targetId: TARGET, acceptedAnswers: [longQuote], points: 2 }] });
    expect(() => toPublicSample(q, meta)).toThrow(/verbatim|short phrase/i);
  });

  it("rejects a question with no accepted answer", () => {
    const q = question({ parts: [{ targetId: TARGET, acceptedAnswers: [], points: 2 }] });
    expect(() => toPublicSample(q, meta)).toThrow(/accepted answer/i);
  });
});

describe("store write path", () => {
  it("flagPublicSample stores only the served shape and listPublicSamples returns it without evidence", async () => {
    await flagPublicSample(app.db as never, question(), meta, "master@test");
    const listed = await listPublicSamples(app.db as never);
    expect(listed).toHaveLength(1);
    expect(listed[0].questionText).toBe("What did Daniel purpose in his heart?");
    const raw = JSON.stringify(listed);
    expect(raw).not.toContain("evidence");
    expect(raw).not.toContain("portion of the king");
    const row = await app.db.prepare("SELECT data FROM PublicQuestions").first<{ data: string }>().catch(() => null);
    // The store is a dedicated table; no stored column may carry verse text.
    const tableRow = await app.db.prepare("SELECT * FROM PublicQuestions").first<Record<string, unknown>>();
    expect(tableRow).toBeTruthy();
    expect(JSON.stringify(tableRow)).not.toContain("portion of the king");
    void row;
  });

  it("flagPublicSample refuses ineligible questions on the write path too", async () => {
    const multi = question({ parts: [
      { targetId: TARGET, acceptedAnswers: ["One"], points: 1 },
      { targetId: TARGET, acceptedAnswers: ["Two"], points: 1 },
    ] });
    await expect(flagPublicSample(app.db as never, multi, meta, "master@test")).rejects.toThrow();
    expect(await listPublicSamples(app.db as never)).toHaveLength(0);
  });
});

describe("public samples route (Task 16)", () => {
  const samplesUrl = (season: string, book: string) => `/api/v1/public/samples?season=${season}&book=${book}`;
  const markMeta = { book: "Mark", chapter: 1, citation: "Mark 1:1" };
  const markQuestion = (id: string, prompt: string, answer = "The Son of God") => question({
    id, reference: "Mark 1:1", prompt,
    evidence: "The beginning of the gospel of Jesus Christ, the Son of God.",
    parts: [{ targetId: TARGET, acceptedAnswers: [answer], points: 2 }],
  });

  function deepKeys(value: unknown, into = new Set<string>()): Set<string> {
    if (Array.isArray(value)) value.forEach(v => deepKeys(v, into));
    else if (value && typeof value === "object") Object.entries(value).forEach(([k, v]) => { into.add(k); deepKeys(v, into); });
    return into;
  }

  it("pins the server allowlist to the canonical season/book list", () => {
    expect(PUBLIC_SAMPLE_SEASONS).toEqual({
      "pbe-2027": {
        "mark": "Mark", "1-peter": "1 Peter", "2-peter": "2 Peter",
        "1-john": "1 John", "2-john": "2 John", "3-john": "3 John",
      },
    });
  });

  it("serves flagged samples for a book without any session, in the served shape only", async () => {
    await flagPublicSample(app.db as never, markQuestion("a1111111-1111-4111-8111-111111111111", "Whose gospel does Mark open with?"), markMeta, "master@test");
    await flagPublicSample(app.db as never, question(), meta, "master@test"); // Daniel — another book
    const response = await app.fetch(samplesUrl("pbe-2027", "mark"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    const payload = await response.json() as { season: string; book: string; samples: Array<Record<string, unknown>> };
    expect(payload.season).toBe("pbe-2027");
    expect(payload.book).toBe("Mark");
    expect(payload.samples).toHaveLength(1);
    expect(payload.samples[0]).toEqual({
      id: "a1111111-1111-4111-8111-111111111111", book: "Mark", chapter: 1, citation: "Mark 1:1",
      questionText: "Whose gospel does Mark open with?", acceptedAnswerText: "The Son of God",
    });
    // Deep key scan: no evidence field anywhere in the payload.
    expect(deepKeys(payload).has("evidence")).toBe(false);
    expect(JSON.stringify(payload)).not.toContain("beginning of the gospel");
  });

  it("returns a row stored under the canonical display name when fetched by slug", async () => {
    await flagPublicSample(app.db as never, markQuestion("a2222222-2222-4222-8222-222222222222", "Who wrote the Gospel of Mark?"), { book: "1 Peter", chapter: 5, citation: "1 Peter 5:13" }, "master@test");
    const bySlug = await app.fetch(samplesUrl("pbe-2027", "1-peter"));
    expect(bySlug.status).toBe(200);
    const payload = await bySlug.json() as { samples: unknown[] };
    expect(payload.samples).toHaveLength(1);
    // The slug itself is not a stored book value: reading by slug text finds nothing.
    expect(await listPublicSamplesByBook(app.db as never, "1-peter")).toHaveLength(0);
    expect(await listPublicSamplesByBook(app.db as never, "1 Peter")).toHaveLength(1);
  });

  it("never serves unflagged bank questions", async () => {
    const record = { id: "a3333333-3333-4333-8333-333333333333", seasonId: SEASON, published: true, sourceFingerprint: "fixture", question: markQuestion("a3333333-3333-4333-8333-333333333333", "Unflagged?") };
    await app.db.prepare("INSERT INTO Records(kind,id,org_id,season_id,owner_id,data,revision) VALUES('pbe-question-head',?,?,?,?,?,1)")
      .bind(record.id, TEST_ORG, SEASON, SOURCE, JSON.stringify(record)).run();
    const response = await app.fetch(samplesUrl("pbe-2027", "mark"));
    expect(response.status).toBe(200);
    const payload = await response.json() as { samples: unknown[] };
    expect(payload.samples).toHaveLength(0);
  });

  it("404s unknown seasons and books", async () => {
    expect((await app.fetch(samplesUrl("pbe-2099", "mark"))).status).toBe(404);
    expect((await app.fetch(samplesUrl("pbe-2027", "genesis"))).status).toBe(404);
    expect((await app.fetch("/api/v1/public/samples")).status).toBe(404);
  });

  it("404s prototype keys instead of resolving inherited Object.prototype members", async () => {
    // "__proto__"/"toString" on a plain-object map read return inherited
    // members (truthy, non-string) that must never pass the allowlist.
    expect((await app.fetch(samplesUrl("__proto__", "toString"))).status).toBe(404);
    expect((await app.fetch(samplesUrl("pbe-2027", "__proto__"))).status).toBe(404);
    expect((await app.fetch(samplesUrl("pbe-2027", "constructor"))).status).toBe(404);
    expect((await app.fetch(samplesUrl("toString", "mark"))).status).toBe(404);
  });

  it("returns exactly the earliest five when more than five are flagged for a book", async () => {
    for (let i = 1; i <= 7; i++) {
      await app.db.prepare("INSERT INTO PublicQuestions(id,bank_question_id,book,chapter,citation,question_text,accepted_answer_text,flagged_by,created_at) VALUES(?,?,?,?,?,?,?,?,?)")
        .bind(`mark-q${i}`, `mark-q${i}`, "Mark", 1, `Mark 1:${i}`, `Question ${i}?`, "Answer", "master@test", 1_700_000_000_000 + i).run();
    }
    const response = await app.fetch(samplesUrl("pbe-2027", "mark"));
    const payload = await response.json() as { samples: Array<{ id: string }> };
    expect(payload.samples.map(s => s.id)).toEqual(["mark-q1", "mark-q2", "mark-q3", "mark-q4", "mark-q5"]);
  });

  it("handlePublicSamples ignores other paths and rejects non-GET on its own path", async () => {
    const env = { DB: app.db } as never;
    expect(await handlePublicSamples(new Request("https://erudoza.test/api/v1/public/other"), env)).toBeNull();
    await expect(handlePublicSamples(new Request("https://erudoza.test/api/v1/public/samples?season=pbe-2027&book=mark", { method: "POST" }), env)).rejects.toThrow(/route not found/i);
  });
});

describe("master-admin flagging route", () => {
  async function seedBankRecord(q: PbeQuestion, published = true) {
    const record = { id: q.id, seasonId: SEASON, published, sourceFingerprint: "fixture", question: q };
    await app.db.prepare("INSERT INTO Records(kind,id,org_id,season_id,owner_id,data,revision) VALUES('pbe-question-head',?,?,?,?,?,1)")
      .bind(q.id, TEST_ORG, SEASON, SOURCE, JSON.stringify(record)).run();
  }
  const flag = (cookie: string, payload: unknown) => app.fetch("/api/v1/admin/public-questions/flag", {
    method: "POST",
    headers: { Origin: "https://erudoza.test", "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(payload),
  });
  const payloadFor = (q: PbeQuestion) => ({ orgId: TEST_ORG, seasonId: SEASON, questionId: q.id, ...meta });

  it("rejects flagging by a signed-in non-master account", async () => {
    const q = question();
    await seedBankRecord(q);
    const cookie = (await app.login()).headers.get("set-cookie")!.split(";")[0];
    const response = await flag(cookie, payloadFor(q));
    expect(response.status).toBe(403);
    expect(await listPublicSamples(app.db as never)).toHaveLength(0);
  });

  it("rejects flagging without any session", async () => {
    const q = question();
    await seedBankRecord(q);
    const response = await app.fetch("/api/v1/admin/public-questions/flag", {
      method: "POST",
      headers: { Origin: "https://erudoza.test", "Content-Type": "application/json" },
      body: JSON.stringify(payloadFor(q)),
    });
    expect(response.status).toBe(401);
  });

  it("master admin flags an eligible bank question and it enters the public set", async () => {
    const q = question();
    await seedBankRecord(q);
    await app.db.prepare("UPDATE Users SET email='viticopq12@gmail.com' WHERE user_name='coach'").run();
    const cookie = (await app.login()).headers.get("set-cookie")!.split(";")[0];
    const response = await flag(cookie, payloadFor(q));
    expect(response.status).toBe(201);
    const served = await response.json() as Record<string, unknown>;
    expect(served.questionText).toBe(q.prompt);
    expect(served.acceptedAnswerText).toBe("Not to defile himself");
    expect(served).not.toHaveProperty("evidence");
    expect(await listPublicSamples(app.db as never)).toHaveLength(1);
  });

  it("contract: the exact body the flag UI builds flags a Mark question and the public route then serves it", async () => {
    // The client (PbePublicSampleFlag via pbeApi.flagPublicSample) posts
    // exactly { orgId, seasonId, questionId, book, chapter, citation } —
    // orgId/seasonId come from the editor's org/season props. This test
    // posts that shape verbatim through the real app (no mocked seam) so
    // a client/server field drift fails here, not in production.
    const q = question({
      id: "99999999-9999-4999-8999-999999999999",
      reference: "Mark 1:1",
      prompt: "Whose gospel does Mark open with?",
      evidence: "The beginning of the gospel of Jesus Christ, the Son of God.",
      parts: [{ targetId: TARGET, acceptedAnswers: ["The Son of God"], points: 2 }],
    });
    await seedBankRecord(q);
    await app.db.prepare("UPDATE Users SET email='viticopq12@gmail.com' WHERE user_name='coach'").run();
    const cookie = (await app.login()).headers.get("set-cookie")!.split(";")[0];
    const response = await flag(cookie, { orgId: TEST_ORG, seasonId: SEASON, questionId: q.id, book: "Mark", chapter: 1, citation: "Mark 1:1" });
    expect(response.status).toBe(201);
    const served = await app.fetch("/api/v1/public/samples?season=pbe-2027&book=mark");
    expect(served.status).toBe(200);
    const payload = await served.json() as { book: string; samples: Array<Record<string, unknown>> };
    expect(payload.book).toBe("Mark");
    expect(payload.samples).toHaveLength(1);
    expect(payload.samples[0]).toEqual({
      id: q.id, book: "Mark", chapter: 1, citation: "Mark 1:1",
      questionText: "Whose gospel does Mark open with?", acceptedAnswerText: "The Son of God",
    });
    expect(JSON.stringify(payload)).not.toContain("evidence");
  });

  it("master admin flagging a multi-part question is rejected and nothing is stored", async () => {
    const q = question({ id: "77777777-7777-4777-8777-777777777777", parts: [
      { targetId: TARGET, acceptedAnswers: ["One"], points: 1 },
      { targetId: TARGET, acceptedAnswers: ["Two"], points: 1 },
    ] });
    await seedBankRecord(q);
    await app.db.prepare("UPDATE Users SET email='viticopq12@gmail.com' WHERE user_name='coach'").run();
    const cookie = (await app.login()).headers.get("set-cookie")!.split(";")[0];
    const response = await flag(cookie, payloadFor(q));
    expect(response.status).toBe(400);
    expect(await listPublicSamples(app.db as never)).toHaveLength(0);
  });

  it("master admin cannot flag an unpublished bank question", async () => {
    const q = question({ id: "88888888-8888-4888-8888-888888888888" });
    await seedBankRecord(q, false);
    await app.db.prepare("UPDATE Users SET email='viticopq12@gmail.com' WHERE user_name='coach'").run();
    const cookie = (await app.login()).headers.get("set-cookie")!.split(";")[0];
    const response = await flag(cookie, payloadFor(q));
    expect(response.status).toBe(400);
    expect(await listPublicSamples(app.db as never)).toHaveLength(0);
  });
});
