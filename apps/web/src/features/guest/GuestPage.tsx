import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Input, LinkButton, LoadingState, Notice, PageHeader, Panel } from "../../components/ui";
import { AppFooter } from "../../components/ui/AppFooter";
import { fetchGuestQuestions, fetchGuestSampler, startGuestSession, type GuestQuestion, type GuestSamplerData } from "../../api/guest";
import { GuestSampler } from "./GuestSampler";

const CODE_KEY = "erudoza.guest.playerCode";
const EXPIRY_KEY = "erudoza.guest.expiresAt";

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
function isCorrect(given: string, accepted: string): boolean {
  const a = normalize(given), b = normalize(accepted);
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

type State =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "ready"; code: string; questions: GuestQuestion[]; sampler: GuestSamplerData | null; index: number; answer: string; feedback: boolean | null }
  | { phase: "sampler"; code: string; total: number; sampler: GuestSamplerData }
  | { phase: "done"; code: string; total: number; samplerCompleted: boolean };

export function GuestPage() {
  const [state, setState] = useState<State>({ phase: "loading" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        let code = sessionStorage.getItem(CODE_KEY);
        const expiry = sessionStorage.getItem(EXPIRY_KEY);
        if (!code || !expiry || Date.parse(expiry) <= Date.now()) {
          const session = await startGuestSession();
          code = session.playerCode;
          sessionStorage.setItem(CODE_KEY, session.playerCode);
          sessionStorage.setItem(EXPIRY_KEY, session.expiresAt);
        }
        let questions: GuestQuestion[];
        try {
          questions = await fetchGuestQuestions(code);
        } catch (error) {
          if (!(error instanceof Error && error.message === "GUEST_EXPIRED")) throw error;
          // Stored code expired or was revoked: start one fresh guest quest.
          const session = await startGuestSession();
          code = session.playerCode;
          sessionStorage.setItem(CODE_KEY, session.playerCode);
          sessionStorage.setItem(EXPIRY_KEY, session.expiresAt);
          questions = await fetchGuestQuestions(code);
        }
        // The activity sampler is a bonus lap after the questions: load it
        // best-effort, and never let its failure block the sample quest.
        let sampler: GuestSamplerData | null = null;
        try { sampler = await fetchGuestSampler(code); } catch { sampler = null; }
        if (!cancelled) setState({ phase: "ready", code, questions, sampler, index: 0, answer: "", feedback: null });
      } catch {
        if (!cancelled) setState({ phase: "error", message: "Could not start a guest quest. Check your connection and try again." });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const next = () => {
    if (state.phase !== "ready") return;
    if (state.index + 1 >= state.questions.length) {
      if (state.sampler && state.sampler.cards.length > 0) {
        setState({ phase: "sampler", code: state.code, total: state.questions.length, sampler: state.sampler });
      } else {
        setState({ phase: "done", code: state.code, total: state.questions.length, samplerCompleted: false });
      }
    } else {
      setState({ ...state, index: state.index + 1, answer: "", feedback: null });
    }
  };

  return (
    <main className="training-public">
      <div className="public-content">
        <p><Link to="/login">← Back to sign in</Link></p>
        <PageHeader title="Sample quest" description="Try a few PBE practice questions — no account needed." />
        <Notice tone="info" data-testid="guest-notice">Guest — progress isn&apos;t saved. Your answers stay on this device and this quest ends when your player code expires.</Notice>
        {state.phase === "loading" && <LoadingState label="Starting your guest quest…" />}
        {state.phase === "error" && <Panel><Notice tone="danger">{state.message}</Notice><Button onClick={() => window.location.reload()}>Try again</Button></Panel>}
        {state.phase === "ready" && state.questions.length > 0 && (() => {
          const question = state.questions[state.index];
          return (
            <Panel>
              <p className="ds-caption">Question {state.index + 1} of {state.questions.length} · {question.citation}</p>
              <h2 data-testid="guest-question">{question.questionText}</h2>
              <label htmlFor="guest-answer">Your answer</label>
              <Input id="guest-answer" data-testid="guest-answer" value={state.answer}
                onChange={(event) => setState({ ...state, answer: event.target.value, feedback: null })}
                placeholder="Type your answer" autoComplete="off" />
              {state.feedback === null
                ? <Button data-testid="guest-check" disabled={!state.answer.trim()}
                    onClick={() => setState({ ...state, feedback: isCorrect(state.answer, question.acceptedAnswerText) })}>
                    Check answer
                  </Button>
                : <>
                    <Notice tone={state.feedback ? "success" : "info"} data-testid="guest-feedback">
                      {state.feedback
                        ? "That's it — well recalled!"
                        : `Not quite — the answer is: ${question.acceptedAnswerText}`}
                    </Notice>
                    <Button data-testid="guest-next" onClick={next}>
                      {state.index + 1 >= state.questions.length
                        ? (state.sampler && state.sampler.cards.length > 0 ? "Try the activity sampler" : "Finish the quest")
                        : "Next question"}
                    </Button>
                  </>}
              <p className="ds-caption" data-testid="guest-code">Your player code: <strong>{state.code}</strong> — it works for 24 hours, so you can pick this quest back up on this device.</p>
            </Panel>
          );
        })()}
        {state.phase === "ready" && state.questions.length === 0 && (
          <Panel><Notice tone="info">No sample questions are ready yet — check back soon.</Notice></Panel>
        )}
        {state.phase === "sampler" && (
          <GuestSampler sampler={state.sampler} onFinish={(completed) => setState({ phase: "done", code: state.code, total: state.total, samplerCompleted: completed })} />
        )}
        {state.phase === "done" && (
          <Panel>
            <h2>Quest complete!</h2>
            <p>You answered {state.total} sample questions{state.samplerCompleted ? " and tried all five activity types" : ""}. Ready for the full adventure? Clubs join Erudoza through their coach.</p>
            <LinkButton to="/signup" data-testid="guest-coach-cta">Create a club</LinkButton>
            <p className="ds-caption">Students: ask your coach to set up your account, then sign in with the account they give you.</p>
          </Panel>
        )}
      </div>
      <AppFooter variant="public" />
    </main>
  );
}
