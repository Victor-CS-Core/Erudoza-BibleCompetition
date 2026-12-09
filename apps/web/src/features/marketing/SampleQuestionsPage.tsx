import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ErudozaWordmark } from "../../components/brand/ErudozaWordmark";
import { useAuth } from "../../auth/AuthContext";
import { AppFooter } from "../../components/ui/AppFooter";
import { Button, LinkButton, LoadingState, Notice, PageHeader, Panel } from "../../components/ui";
import { RouteProblemPage } from "../../app/RouteProblemPage";
import { fetchPublicSamples, PublicSamplesNotFound, type PublicSample } from "../../api/publicSamples";
import { findSampleBook } from "./sampleBooks";
import "../../styles/training-public.css";

/**
 * Public per-book sample questions (Combined Plan Task 16), served at
 * /try/<season>/<book> from the curated public set. No account needed.
 * Scripture passage text is never part of this surface: the API serves
 * question prompts, citations, and short accepted answers only.
 */
type State =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "not-found" }
  | { phase: "ready"; samples: PublicSample[] };

function SampleCard({ sample }: { sample: PublicSample }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <Panel as="article" className="public-sample-card">
      <p className="ds-eyebrow">{sample.citation}</p>
      <p className="public-sample-question">{sample.questionText}</p>
      <Button
        variant="secondary"
        aria-expanded={revealed}
        onClick={() => setRevealed(value => !value)}
        data-testid="sample-reveal"
      >
        {revealed ? "Hide answer" : "Reveal answer"}
      </Button>
      {revealed && <p className="public-sample-answer"><strong>Answer:</strong> {sample.acceptedAnswerText}</p>}
    </Panel>
  );
}

export function SampleQuestionsPage() {
  const { season: seasonSlug, book: bookSlug } = useParams();
  const found = useMemo(() => findSampleBook(seasonSlug, bookSlug), [seasonSlug, bookSlug]);
  const { me } = useAuth();
  const [state, setState] = useState<State>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!found) return;
    let cancelled = false;
    setState({ phase: "loading" });
    (async () => {
      try {
        const page = await fetchPublicSamples(found.season.slug, found.book.slug);
        if (!cancelled) setState({ phase: "ready", samples: page.samples });
      } catch (error) {
        if (cancelled) return;
        if (error instanceof PublicSamplesNotFound) setState({ phase: "not-found" });
        else setState({ phase: "error", message: error instanceof Error ? error.message : "Could not load the sample questions. Please try again." });
      }
    })();
    return () => { cancelled = true; };
  }, [found, attempt]);

  // Unknown season/book pair: the standard not-found treatment, decided
  // from the shared map alone — no request is made.
  if (!found || state.phase === "not-found") return <RouteProblemPage notFound />;

  const home = me?.kind === "Adult" ? "/admin" : "/student";
  const bookName = found.book.name;
  return (
    <div className="training-public public-samples">
      <a className="training-skip" href="#public-main">Skip to content</a>
      <header className="public-header">
        <Link to="/" aria-label="Erudoza home"><ErudozaWordmark inverted /></Link>
        <div className="public-header-actions">
          {me
            ? <LinkButton to={home} variant="secondary">Back to workspace</LinkButton>
            : <LinkButton to="/login" variant="secondary">Sign in</LinkButton>}
        </div>
      </header>
      <main id="public-main" className="public-samples-body" tabIndex={-1}>
        <PageHeader
          title={`Sample questions · ${bookName}`}
          description={`A taste of the questions Pathfinder Bible Experience teams practise in Erudoza, drawn from the book of ${bookName}. No account needed — try each question, then reveal the answer to check yourself.`}
        />
        {state.phase === "loading" && <LoadingState label="Loading sample questions…" />}
        {state.phase === "error" && (
          <Panel>
            <Notice tone="danger">{state.message}</Notice>
            <Button onClick={() => setAttempt(value => value + 1)}>Try again</Button>
          </Panel>
        )}
        {state.phase === "ready" && state.samples.length === 0 && (
          <Notice tone="info">Sample questions for {bookName} are being prepared — this book&apos;s set is still being curated. Check back soon.</Notice>
        )}
        {state.phase === "ready" && state.samples.length > 0 && (
          <div className="public-samples-list">
            {state.samples.map(sample => <SampleCard key={sample.id} sample={sample} />)}
          </div>
        )}
        <Panel className="public-samples-cta" aria-labelledby="samples-cta-title">
          <h2 id="samples-cta-title" className="ds-section-title">Coach a PBE team?</h2>
          <p>Create your club in Erudoza and your team can practise the full question bank for this season — assigned passages, team rooms, and progress you can see.</p>
          <LinkButton to="/signup" size="large" data-testid="samples-coach-cta">Create your club</LinkButton>
          <p className="ds-caption">Students: use the account provided by your coach.</p>
        </Panel>
      </main>
      <AppFooter variant="public" supportEnabled />
    </div>
  );
}
