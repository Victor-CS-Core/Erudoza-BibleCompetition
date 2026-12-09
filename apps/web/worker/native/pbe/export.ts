import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { RequestContext } from "../types";
import { body, HttpError } from "../types";
import { guid } from "./bank";
import type { PbeQuestionRecord } from "./bank";
import type { PbeQuestion } from "./types";

/**
 * PDF export for projector/paper (Combined Plan Task 17). Server-side
 * generation with pdf-lib (the plan's measured Option A; HTML-to-PDF via a
 * browser service was rejected on the record).
 *
 * Content mapping is pinned: question pages carry citation + prompt only;
 * the answer key sits on separated final pages with each part's accepted
 * answers joined " / " within a part and "; " across parts. The bank
 * `evidence` field is NEVER read into the layout model or the PDF.
 *
 * Test seam: buildExportLayout produces an inspectable layout model
 * (ordered pages of ordered lines, tagged by section) and renderExportPdf
 * draws exactly that model. pdf-lib cannot extract text, so tests assert
 * on the model plus a byte-level smoke check — never on extracted text.
 */

export interface PdfLayoutLine {
  text: string;
  size: number;
  bold: boolean;
  gapBefore: number;
}

export interface PdfLayoutPage {
  section: "questions" | "key";
  lines: PdfLayoutLine[];
}

export interface PdfLayout {
  pages: PdfLayoutPage[];
}

/** Measures text width in points for a given size/weight. The production
 *  measurer wraps the embedded Helvetica fonts; tests build the same one
 *  via createPdfMeasurer so layout assertions use real metrics. */
export type TextMeasurer = (text: string, size: number, bold: boolean) => number;

export async function createPdfMeasurer(): Promise<TextMeasurer> {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  return (text, size, isBold) => (isBold ? bold : regular).widthOfTextAtSize(text, size);
}

const PAGE_WIDTH = 612; // US Letter, points
const PAGE_HEIGHT = 792;
const MARGIN = 54;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const TOP_Y = PAGE_HEIGHT - MARGIN;
const BOTTOM_Y = MARGIN;

const TITLE_SIZE = 20;
const HEADING_SIZE = 15;
const CITATION_SIZE = 12;
const PROMPT_SIZE = 14;
const ANSWER_SIZE = 12.5;

function lineHeight(size: number): number {
  return size * 1.4;
}

/**
 * WinAnsi (CP1252) encodability. The embedded Helvetica fonts can only
 * draw WinAnsi characters — pdf-lib throws on anything else (an emoji in
 * coach-authored text would 503 the whole export). This predicate
 * (printable ASCII, the Latin-1 supplement, and the CP1252 punctuation
 * code points) was verified to match pdf-lib's own Encodings.WinAnsi
 * table exactly across the BMP. Unencodable characters become "?".
 */
const WINANSI_EXTRA_CODE_POINTS = new Set([
  0x20AC, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6,
  0x2030, 0x0160, 0x2039, 0x0152, 0x017D, 0x2018, 0x2019, 0x201C,
  0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A,
  0x0153, 0x017E, 0x0178,
]);

function isWinAnsiEncodable(codePoint: number): boolean {
  return (codePoint >= 0x20 && codePoint <= 0x7E)
    || (codePoint >= 0xA0 && codePoint <= 0xFF)
    || WINANSI_EXTRA_CODE_POINTS.has(codePoint);
}

export function sanitizeForWinAnsi(text: string): string {
  let out = "";
  for (const ch of text) {
    out += isWinAnsiEncodable(ch.codePointAt(0)!) ? ch : "?";
  }
  return out;
}

function wrapText(text: string, size: number, bold: boolean, measure: TextMeasurer): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, size, bold) <= CONTENT_WIDTH || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

class LayoutBuilder {
  pages: PdfLayoutPage[] = [];
  private y = TOP_Y;

  constructor(private section: "questions" | "key", private measure: TextMeasurer) {
    this.pages.push({ section, lines: [] });
  }

  private get page(): PdfLayoutPage {
    return this.pages[this.pages.length - 1];
  }

  private newPage() {
    this.pages.push({ section: this.section, lines: [] });
    this.y = TOP_Y;
  }

  add(text: string, size: number, bold: boolean, gapBefore = 0) {
    // Every rendered line flows through here — sanitize before measuring
    // and wrapping so non-WinAnsi coach text can never reach drawText.
    const parts = wrapText(sanitizeForWinAnsi(text), size, bold, this.measure);
    parts.forEach((part, index) => {
      const gap = index === 0 ? gapBefore : 0;
      if (this.y - gap - lineHeight(size) < BOTTOM_Y) this.newPage();
      this.page.lines.push({ text: part, size, bold, gapBefore: gap });
      this.y -= gap + lineHeight(size);
    });
  }
}

function buildSection(
  section: "questions" | "key",
  heading: string,
  entries: Array<{ citation: string; body: string; bodySize: number }>,
  measure: TextMeasurer,
): PdfLayoutPage[] {
  const builder = new LayoutBuilder(section, measure);
  builder.add(heading, HEADING_SIZE, true, 0);
  entries.forEach((entry, index) => {
    builder.add(`${index + 1}. ${entry.citation}`, CITATION_SIZE, true, index === 0 ? 10 : 16);
    builder.add(entry.body, entry.bodySize, false, 2);
  });
  return builder.pages;
}

/**
 * Builds the full layout: question pages first (citation + prompt, in
 * selection order), then the answer key starting on a fresh page. Only
 * reference, prompt, and accepted answers are read from each question —
 * evidence is never touched.
 */
export function buildExportLayout(questions: PbeQuestion[], measure: TextMeasurer): PdfLayout {
  const questionPages = buildSection(
    "questions",
    "PBE practice set — Questions (English)",
    questions.map(q => ({ citation: q.reference, body: q.prompt, bodySize: PROMPT_SIZE })),
    measure,
  );
  const keyPages = buildSection(
    "key",
    "Answer key",
    questions.map(q => ({
      citation: q.reference,
      body: q.parts.map(part => part.acceptedAnswers.join(" / ")).join("; "),
      bodySize: ANSWER_SIZE,
    })),
    measure,
  );
  const titlePage: PdfLayoutPage = {
    section: "questions",
    lines: [
      { text: "Erudoza — PBE practice set", size: TITLE_SIZE, bold: true, gapBefore: 0 },
      { text: `${questions.length} question${questions.length === 1 ? "" : "s"} · English · Answer key on the final pages`, size: CITATION_SIZE, bold: false, gapBefore: 8 },
    ],
  };
  // Fold the title block into the first questions page so the set opens
  // with its heading instead of a near-empty title page.
  const [firstQuestionPage, ...restQuestionPages] = questionPages;
  const mergedFirst: PdfLayoutPage = {
    section: "questions",
    lines: [...titlePage.lines, ...firstQuestionPage.lines],
  };
  return { pages: [mergedFirst, ...restQuestionPages, ...keyPages] };
}

export async function renderExportPdf(questions: PbeQuestion[]): Promise<Uint8Array<ArrayBuffer>> {
  const measure = await createPdfMeasurer();
  const layout = buildExportLayout(questions, measure);
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(0.07, 0.09, 0.12);
  layout.pages.forEach((layoutPage, pageIndex) => {
    const page = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    let y = TOP_Y;
    for (const line of layoutPage.lines) {
      y -= line.gapBefore;
      const font: PDFFont = line.bold ? bold : regular;
      page.drawText(line.text, { x: MARGIN, y: y - line.size, size: line.size, font, color: ink });
      y -= lineHeight(line.size);
    }
    const footer = `Page ${pageIndex + 1} of ${layout.pages.length}`;
    page.drawText(footer, { x: PAGE_WIDTH / 2 - regular.widthOfTextAtSize(footer, 9) / 2, y: 30, size: 9, font: regular, color: rgb(0.4, 0.43, 0.47) });
  });
  // pdf-lib allocates a fresh ArrayBuffer for save(); the cast states that
  // for the Response-body typing.
  return (await doc.save()) as Uint8Array<ArrayBuffer>;
}

/**
 * POST /questions/export — dispatched from pbeRoutes AFTER its admin()
 * gate, so only Adult Owner/Admin actors reach this handler, with the
 * route's org + season scoping inherited from ctx. Loads are by published
 * head, org + season scoped, mirroring handlePublicQuestionFlag: any ID
 * that does not resolve to a published head in this org and season fails
 * the whole request with 404 — nothing partial is ever exported.
 */
export async function handlePbeExport(ctx: RequestContext, seasonId: string): Promise<Response> {
  const input = await body<{ questionIds?: unknown }>(ctx.request, 16_384);
  if (!input || !Array.isArray(input.questionIds) || input.questionIds.length < 1 || input.questionIds.length > 100) {
    throw new HttpError(400, "Export 1–100 questions at a time.");
  }
  const ids: string[] = [];
  for (const raw of input.questionIds) {
    let id: string;
    try {
      id = guid(raw);
    } catch {
      throw new HttpError(404, "Question was not found in this season.");
    }
    if (!ids.includes(id)) ids.push(id);
  }
  const questions: PbeQuestion[] = [];
  for (const id of ids) {
    const row = await ctx.env.DB.prepare("SELECT data FROM Records WHERE kind='pbe-question-head' AND id=? AND org_id=? AND season_id=?")
      .bind(id, ctx.orgId, seasonId).first<{ data: string }>();
    if (!row) throw new HttpError(404, "Question was not found in this season.");
    const record = JSON.parse(row.data) as PbeQuestionRecord;
    if (!record.published || record.question?.id !== id) throw new HttpError(404, "Question was not found in this season.");
    questions.push(record.question);
  }
  const bytes = await renderExportPdf(questions);
  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="erudoza-pbe-practice-set.pdf"',
      "Cache-Control": "no-store",
    },
  });
}
