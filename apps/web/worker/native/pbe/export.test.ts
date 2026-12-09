// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { createNativeTestApp, TEST_ORG, TEST_USER } from "../test-runtime";
import { Store } from "../store";
import type { Env } from "../types";
import { buildExportLayout, createPdfMeasurer, renderExportPdf } from "./export";
import type { PbeQuestion } from "./types";

const app = await createNativeTestApp();
afterAll(async () => { await app.runtime.dispose(); });

const season = "cccccccc-0000-0000-0000-000000000001";
const pack = "00000000-0000-0000-0000-000000000002";
const srcA = "aaaaaaaa-0000-0000-0000-000000000003";
const srcB = "bbbbbbbb-0000-0000-0000-000000000006";
const targetA = "00000000-0000-0000-0000-000000000004";
const targetB = "00000000-0000-0000-0000-000000000005";
const studentId = "dddddddd-0000-0000-0000-000000000001";
const cmId = "dddddddd-0000-0000-0000-000000000002";
const foreignId = "eeeeeeee-0000-0000-0000-000000000009";

// The evidence excerpt is a verbatim slice of the seeded sources'
// canonical text (import enforces that). Its distinctive tail — "walked
// together" — appears in no prompt and no accepted answer, so any layout
// line containing it proves evidence leaked into the PDF model.
const EVIDENCE = "Alpha and Beta walked together";

function question(id: string, reference: string, prompt: string, parts: PbeQuestion["parts"]): PbeQuestion {
  return {
    schemaVersion: 2, id, version: 1, contentPackId: pack, sourceUnitId: srcA, sourceUnitIds: [srcA, srcB],
    sourceKind: "Scripture", reference, evidence: EVIDENCE, kind: "ShortAnswer", prompt, ordered: false, parts,
  };
}
const q1 = question("00000000-0000-0000-0000-000000000001", "GEN 1:1; GEN 1:2", "Name both labels.", [
  { targetId: targetA, acceptedAnswers: ["Alpha", "Beta"], points: 1 },
  { targetId: targetB, acceptedAnswers: ["Gamma"], points: 1 },
]);
const q2 = question("00000000-0000-0000-0000-000000000007", "GEN 1:1; GEN 1:2", "What moved over the waters?", [
  { targetId: targetA, acceptedAnswers: ["The Spirit"], points: 1 },
]);
const q3 = question("00000000-0000-0000-0000-000000000008", "GEN 1:1; GEN 1:2", "What did God say first?", [
  { targetId: targetA, acceptedAnswers: ["Let there be light"], points: 1 },
]);
const targets = [
  { id: targetA, sourceUnitIds: [srcA, srcB], skill: "FactualRecall", label: "Both labels" },
  { id: targetB, sourceUnitIds: [srcA], skill: "FactualRecall", label: "Second label" },
];

let coachCookie = "";
const base = `/api/v1/organizations/${TEST_ORG}/practice/pbe/seasons/${season}`;
function send(path: string, cookie: string, value?: unknown) {
  return app.fetch(base + path, {
    method: value === undefined ? "GET" : "POST",
    headers: { Cookie: cookie, Origin: "https://erudoza.test", "Content-Type": "application/json" },
    body: value === undefined ? undefined : JSON.stringify(value),
  });
}
async function loginAs(identifier: string): Promise<string> {
  const response = await app.fetch("/api/v1/auth/login", {
    method: "POST", headers: { Origin: "https://erudoza.test", "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password: "Testing!123" }),
  });
  expect(response.status).toBe(200);
  return response.headers.get("set-cookie")!.split(";")[0];
}

beforeAll(async () => {
  const store = new Store(app.db as unknown as Env["DB"]);
  await store.insert("season", season, TEST_ORG, { id: season, organizationId: TEST_ORG, status: "Active", pbeEnabled: true });
  await store.insert("pack", pack, TEST_ORG, { id: pack, isActive: true, licensingStatus: "approved", sourceType: "Scripture" });
  for (const [id, verse] of [[srcA, 1], [srcB, 2]] as const) {
    await store.insert("source", id, TEST_ORG, { id, contentPackId: pack, bookKey: "GEN", chapter: 1, verse, ordinal: verse, citation: `GEN 1:${verse}`, canonicalText: "In the beginning Alpha and Beta walked together in the garden", isActive: true }, { ownerId: pack });
  }
  await store.insert("scope", season, TEST_ORG, { contentPackId: pack, includes: [{ bookKey: "GEN", startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 2 }], excludes: [] });
  // A student and a Content Manager in the same org, sharing the test
  // password hash, for the actor-denial cases.
  await app.db.prepare("INSERT INTO Users(id,org_id,user_name,display_name,kind,role,password_hash,credential_version) SELECT ?,org_id,'export-student','Student','Student','Student',password_hash,credential_version FROM Users WHERE id=?").bind(studentId, TEST_USER).run();
  await app.db.prepare("INSERT INTO Users(id,org_id,user_name,display_name,kind,role,password_hash,credential_version) SELECT ?,org_id,'export-cm','Content Manager','Adult','Content Manager',password_hash,credential_version FROM Users WHERE id=?").bind(cmId, TEST_USER).run();
  coachCookie = (await app.login()).headers.get("set-cookie")!.split(";")[0];
  expect((await send("/questions/import", coachCookie, { questions: [q1, q2, q3], targets })).status).toBe(204);
  expect((await send(`/questions/${q1.id}/1/publish`, coachCookie, {})).status).toBe(204);
  expect((await send(`/questions/${q2.id}/1/publish`, coachCookie, {})).status).toBe(204);
  // A published head that belongs to another organization entirely.
  await app.db.prepare("INSERT INTO Organizations(id,name,slug) VALUES('22222222-2222-4222-8222-222222222222','Other Club','other-club')").run();
  await app.db.prepare("INSERT INTO Records(kind,id,org_id,season_id,data,revision) VALUES('pbe-question-head',?,'22222222-2222-4222-8222-222222222222',?,?,1)")
    .bind(foreignId, season, JSON.stringify({ id: foreignId, seasonId: season, published: true, sourceFingerprint: "x", question: { ...q1, id: foreignId } })).run();
}, 60000);

describe("buildExportLayout (the test seam)", () => {
  it("keeps questions and the answer key in separated sections, in selection order, with the key's join format", async () => {
    const layout = buildExportLayout([q2, q1], await createPdfMeasurer());
    const questionPages = layout.pages.filter(p => p.section === "questions");
    const keyPages = layout.pages.filter(p => p.section === "key");
    expect(questionPages.length).toBeGreaterThan(0);
    expect(keyPages.length).toBeGreaterThan(0);
    // The key starts on a fresh page whose first content is its heading.
    expect(keyPages[0].lines[0].text).toBe("Answer key");
    const questionText = questionPages.flatMap(p => p.lines.map(l => l.text)).join("\n");
    expect(questionText).toContain("What moved over the waters?");
    expect(questionText).toContain("Name both labels.");
    // Selection order: q2's prompt appears before q1's, numbered 1 then 2.
    expect(questionText).toContain("1. GEN 1:1; GEN 1:2");
    expect(questionText).toContain("2. GEN 1:1; GEN 1:2");
    expect(questionText.indexOf("What moved over the waters?")).toBeLessThan(questionText.indexOf("Name both labels."));
    // No answers and no evidence on the question pages.
    expect(questionText).not.toContain("The Spirit");
    expect(questionText).not.toContain("Alpha");
    expect(questionText).not.toContain("walked together");
    const keyText = keyPages.flatMap(p => p.lines.map(l => l.text)).join("\n");
    // Parts joined " / " within a part and "; " across parts.
    expect(keyText).toContain("Alpha / Beta; Gamma");
    expect(keyText).toContain("The Spirit");
    expect(keyText).not.toContain("walked together");
    // The unselected question appears nowhere.
    expect(questionText + keyText).not.toContain("What did God say first?");
    expect(questionText + keyText).not.toContain("Let there be light");
  });

  it("sanitizes non-WinAnsi coach text in the layout model instead of throwing at render time", async () => {
    const tricky = question(q1.id, "GEN 1:1; GEN 1:2", "What did God say? \u201CIt is good\u201D \u{1F389}", q1.parts);
    const layout = buildExportLayout([tricky], await createPdfMeasurer());
    const allText = layout.pages.flatMap(p => p.lines.map(l => l.text)).join("\n");
    // Curly quotes ARE WinAnsi (U+201C/U+201D) and survive untouched; the
    // emoji is not encodable and is replaced with "?" — never a throw.
    expect(allText).toContain("\u201CIt is good\u201D ?");
    expect(allText).not.toContain("\u{1F389}");
    const bytes = await renderExportPdf([tricky]);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  });

  it("wraps long prompts within the content width", async () => {
    const measure = await createPdfMeasurer();
    const long = question(q1.id, "GEN 1:1; GEN 1:2", "word ".repeat(60).trim(), q1.parts);
    const layout = buildExportLayout([long], measure);
    for (const page of layout.pages) for (const line of page.lines) {
      expect(measure(line.text, line.size, line.bold)).toBeLessThanOrEqual(612 - 54 * 2 + 0.01);
    }
    const promptLines = layout.pages[0].lines.filter(l => l.text.startsWith("word"));
    expect(promptLines.length).toBeGreaterThan(1);
  });
});

describe("renderExportPdf (byte smoke test)", () => {
  it("produces a parseable PDF whose page count matches the layout model", async () => {
    const layout = buildExportLayout([q1, q2], await createPdfMeasurer());
    const bytes = await renderExportPdf([q1, q2]);
    expect(bytes.length).toBeGreaterThan(0);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(layout.pages.length);
  });
});

describe("POST /questions/export", () => {
  it("returns the selected set as a PDF attachment for the coach", async () => {
    const response = await send("/questions/export", coachCookie, { questionIds: [q2.id, q1.id] });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/pdf");
    expect(response.headers.get("content-disposition")).toContain("attachment");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
  });

  it("fails the whole request with 404 for another org's question — nothing partial", async () => {
    const response = await send("/questions/export", coachCookie, { questionIds: [q1.id, foreignId] });
    expect(response.status).toBe(404);
    expect(response.headers.get("content-type")).not.toContain("application/pdf");
  });

  it("fails with 404 for an unpublished question", async () => {
    expect((await send("/questions/export", coachCookie, { questionIds: [q3.id] })).status).toBe(404);
    expect((await send("/questions/export", coachCookie, { questionIds: [q1.id, q3.id] })).status).toBe(404);
  });

  it("bounds the selection to 1–100 questions", async () => {
    expect((await send("/questions/export", coachCookie, { questionIds: [] })).status).toBe(400);
    expect((await send("/questions/export", coachCookie, { questionIds: Array(101).fill(q1.id) })).status).toBe(400);
  });

  it("denies a learner actor", async () => {
    const cookie = await loginAs("export-student");
    expect((await send("/questions/export", cookie, { questionIds: [q1.id] })).status).toBe(403);
  });

  it("denies a Content Manager actor", async () => {
    const cookie = await loginAs("export-cm");
    expect((await send("/questions/export", cookie, { questionIds: [q1.id] })).status).toBe(403);
  });
});
