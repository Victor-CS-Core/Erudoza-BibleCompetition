import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, LinkButton, LoadingState, Notice, PageHeader, Panel } from "../../components/ui";
import { AppFooter } from "../../components/ui/AppFooter";
import { fetchGuestSampler, startGuestSession, type GuestSamplerData } from "../../api/guest";
import { GuestSampler } from "./GuestSampler";

const CODE_KEY = "erudoza.guest.playerCode";
const EXPIRY_KEY = "erudoza.guest.expiresAt";

type State =
  | { phase: "loading" }
  | { phase: "error"; message: string }
  | { phase: "sampler"; code: string; sampler: GuestSamplerData }
  | { phase: "done"; code: string; sampler: GuestSamplerData; samplerCompleted: boolean };

export function GuestPage() {
  const [state, setState] = useState<State>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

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
        let sampler: GuestSamplerData;
        try {
          sampler = await fetchGuestSampler(code);
        } catch (error) {
          if (!(error instanceof Error && error.message === "GUEST_EXPIRED")) throw error;
          // Stored code expired or was revoked: start one fresh guest demo.
          const session = await startGuestSession();
          code = session.playerCode;
          sessionStorage.setItem(CODE_KEY, session.playerCode);
          sessionStorage.setItem(EXPIRY_KEY, session.expiresAt);
          sampler = await fetchGuestSampler(code);
        }
        if (!cancelled) setState({ phase: "sampler", code, sampler });
      } catch {
        if (!cancelled) setState({ phase: "error", message: "Could not start the guest demo. Check your connection and try again." });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return (
    <main className="training-public">
      <div className="public-content">
        <p><Link to="/login">← Back to sign in</Link></p>
        <PageHeader title="Activity demo" description="Try one of each Erudoza activity type — no account needed." />
        <Notice tone="info" data-testid="guest-notice">Guest — progress isn&apos;t saved. Your answers stay on this device and this demo ends when your player code expires.</Notice>
        {state.phase === "loading" && <LoadingState label="Starting your guest demo…" />}
        {state.phase === "error" && <Panel><Notice tone="danger">{state.message}</Notice><Button onClick={() => window.location.reload()}>Try again</Button></Panel>}
        {state.phase === "sampler" && state.sampler.cards.length > 0 && (
          <>
            <GuestSampler key={attempt} sampler={state.sampler} onFinish={(completed) => setState({ phase: "done", code: state.code, sampler: state.sampler, samplerCompleted: completed })} />
            <p className="ds-caption" data-testid="guest-code">Your player code: <strong>{state.code}</strong> — it works for 24 hours, so you can pick this demo back up on this device.</p>
          </>
        )}
        {state.phase === "sampler" && state.sampler.cards.length === 0 && (
          <Panel>
            <Notice tone="info">The activity demo isn&apos;t ready yet — check back soon.</Notice>
            <Button variant="secondary" onClick={() => window.location.reload()}>Try again</Button>
          </Panel>
        )}
        {state.phase === "done" && (
          <Panel>
            <h2>Demo complete!</h2>
            <p>{state.samplerCompleted
              ? "You tried all five activity types — Fill in the Blank, Verse Builder, Reference Match, What Comes Next, and True/False. Ready for the full adventure? Clubs join Erudoza through their coach."
              : "Ready for the full adventure? Inside Erudoza you can try every activity type. Clubs join through their coach."}</p>
            <LinkButton to="/signup" data-testid="guest-coach-cta">Create a club</LinkButton>
            <p className="ds-caption">Students: ask your coach to set up your account, then sign in with the account they give you.</p>
            <Button
              variant="secondary"
              data-testid="guest-replay"
              onClick={() => {
                setAttempt((value) => value + 1);
                setState({ phase: "sampler", code: state.code, sampler: state.sampler });
              }}
            >
              Play the demo again
            </Button>
          </Panel>
        )}
      </div>
      <AppFooter variant="public" />
    </main>
  );
}
