import { useState } from "react";
import { Link } from "react-router-dom";
import { pbeApi, type PbeAuthorQuestion } from "../../api/practice";
import { Button, Input, Notice, Select } from "../../components/ui";
import { CURRENT_SAMPLE_SEASON } from "../marketing/sampleBooks";

/**
 * "Flag as public sample" (Combined Plan Task 16). Rendered by the bank
 * editor only on a question's published-head row and only when the signed-in
 * account is the master admin (the parent gates on isMasterAdminEmail; the
 * endpoint enforces masterAdmin again server-side). Flagging copies the
 * question into the curated public set served at /try/<season>/<book>;
 * Scripture evidence never goes with it. The book is chosen from the
 * canonical season list — never free text — because the public store keys
 * samples by the exact book name.
 */
export function PbePublicSampleFlag({ question, org, season: bankSeason }: { question: PbeAuthorQuestion; org: string; season: string }) {
  const season = CURRENT_SAMPLE_SEASON;
  const firstCitation = question.reference.split(";")[0]?.trim() ?? question.reference;
  const parsedChapter = Number(/(\d+)\s*:/.exec(firstCitation)?.[1] ?? "");
  const [bookSlug, setBookSlug] = useState("");
  const [chapter, setChapter] = useState(Number.isInteger(parsedChapter) && parsedChapter > 0 ? String(parsedChapter) : "");
  const [citation, setCitation] = useState(firstCitation);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [flaggedBook, setFlaggedBook] = useState<{ name: string; slug: string } | null>(null);

  async function flag() {
    const book = season.books.find(b => b.slug === bookSlug);
    if (!book) { setError("Choose the book this sample belongs to."); return; }
    const chapterNumber = Number(chapter);
    if (!Number.isInteger(chapterNumber) || chapterNumber < 1) { setError("Provide the chapter number for this sample."); return; }
    if (!citation.trim()) { setError("Provide the citation shown on the public page."); return; }
    setPending(true); setError("");
    try {
      await pbeApi.flagPublicSample({ orgId: org, seasonId: bankSeason, questionId: question.id, book: book.name, chapter: chapterNumber, citation: citation.trim() });
      setFlaggedBook(book);
    } catch (e) {
      // Endpoint errors surface verbatim — they state the eligibility rule
      // that failed (for example, only single-part short-answer questions
      // can be flagged).
      setError(e instanceof Error ? e.message : "Could not flag this question as a public sample.");
    } finally { setPending(false); }
  }

  if (flaggedBook) {
    return <div className="pbe-public-sample-flag">
      <Notice tone="success">Flagged as a public sample for {flaggedBook.name}. It now appears on the public sample page for that book.</Notice>
      <p><Link to={`/try/${season.slug}/${flaggedBook.slug}`}>View the public sample page for {flaggedBook.name}</Link></p>
    </div>;
  }
  return <details className="ds-disclosure pbe-public-sample-flag">
    <summary>Flag as public sample</summary>
    <p>Master-admin curation for the public sample pages. Flagging copies this question&apos;s prompt and accepted answer — never the Scripture evidence — into the public set for its book. Only single-part short-answer questions can be flagged; the check runs when you flag and answers plainly.</p>
    {error && <Notice tone="danger">{error}</Notice>}
    <label>Book<Select aria-label="Sample book" value={bookSlug} onChange={e => setBookSlug(e.target.value)}>
      <option value="">Choose a book</option>
      {season.books.map(book => <option key={book.slug} value={book.slug}>{book.name}</option>)}
    </Select></label>
    <label>Chapter<Input aria-label="Sample chapter" type="number" min={1} step={1} value={chapter} onChange={e => setChapter(e.target.value)} /></label>
    <label>Citation<Input aria-label="Sample citation" value={citation} onChange={e => setCitation(e.target.value)} /></label>
    <Button variant="secondary" disabled={pending} onClick={() => void flag()}>{pending ? "Flagging…" : "Flag this question"}</Button>
  </details>;
}
