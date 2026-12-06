import { useState } from "react";
import { Button, Notice, Panel } from "../../components/ui";
import type { GuestSamplerCard, GuestSamplerData } from "../../api/guest";
import { MissingWordsInput } from "../student/MissingWordsInput";
import { ChallengeInput } from "../student/ChallengeInput";
// The shared study inputs above are styled by student.css (answer-choice
// rows, word-diff tokens, builder rows), which the student pages import for
// themselves. The guest route must import it too, or the demo's choices
// render unstyled and crammed (user phone report, 2026-12-05). Same
// pattern as RoomRecapPage.
import "../student/student.css";
import { academyActivityName } from "../student/academyTracks";

/**
 * Task 3B — the guest activity sampler; KRONO-12 — it IS the guest demo.
 * The demo starts here: a guest tries one card of each study activity
 * type, all generated from the labelled public-domain KJV demo passage.
 * Rendering reuses the signed-in study inputs (MissingWordsInput for
 * Fill in the Blank, ChallengeInput — which wraps VerseBuilderInput — for
 * the rest); checking happens on this device against the served answer
 * text. Nothing here is submitted or saved.
 */
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

function cardIsCorrect(card: GuestSamplerCard, answer: string, chunks: number[], slots: Record<number, string>): boolean {
  if (card.activityType === "MissingWords") {
    const hidden = card.tokens.filter((token) => token.hidden).sort((a, b) => a.index - b.index);
    const submitted = hidden.map((token) => slots[token.index] ?? "").join(" ");
    return normalize(submitted) === normalize((card.hiddenWords ?? []).join(" "));
  }
  if (card.activityType === "VerseBuilder") {
    const submitted = chunks.map((id) => card.tokens.find((token) => token.index === id)?.display ?? "").join(" ");
    return normalize(submitted) === normalize(card.answerText);
  }
  return normalize(answer) === normalize(card.answerText);
}

function cardIsAnswered(card: GuestSamplerCard, answer: string, chunks: number[], slots: Record<number, string>): boolean {
  if (card.activityType === "MissingWords") {
    return card.tokens.filter((token) => token.hidden).every((token) => (slots[token.index] ?? "").trim().length > 0);
  }
  if (card.activityType === "VerseBuilder") return chunks.length === card.tokens.length && card.tokens.length > 0;
  return answer.trim().length > 0;
}

export function GuestSampler({ sampler, onFinish }: { sampler: GuestSamplerData; onFinish: (completed: boolean) => void }) {
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [chunks, setChunks] = useState<number[]>([]);
  const [slots, setSlots] = useState<Record<number, string>>({});
  const [feedback, setFeedback] = useState<boolean | null>(null);

  const card = sampler.cards[index];
  const last = index + 1 >= sampler.cards.length;
  const next = () => {
    if (last) { onFinish(true); return; }
    setIndex(index + 1);
    setAnswer("");
    setChunks([]);
    setSlots({});
    setFeedback(null);
  };
  const hiddenTokens = card.tokens.filter((token) => token.hidden).sort((a, b) => a.index - b.index);
  const missingResults = feedback !== null && card.activityType === "MissingWords"
    ? hiddenTokens.map((token, position) => ({
        index: token.index,
        isCorrect: normalize(slots[token.index] ?? "") === normalize(card.hiddenWords?.[position] ?? ""),
        expected: card.hiddenWords?.[position] ?? "",
      }))
    : undefined;

  return (
    <Panel>
      <p className="ds-caption">Activity {index + 1} of {sampler.cards.length} · <span data-testid="sampler-activity-name">{academyActivityName(card.activityType)}</span> · {sampler.passage.citation} (KJV demo)</p>
      {index === 0 ? (
        <>
          <Notice tone="info" data-testid="sampler-demo-label">{sampler.passage.label}</Notice>
          <div className="ds-stack" data-testid="sampler-passage">
            {sampler.passage.verses.map((verse) => (
              <p key={verse.citation} className="er-scripture">
                <strong>{verse.citation}</strong> — {verse.text}
              </p>
            ))}
          </div>
        </>
      ) : null}
      {card.activityType !== "MissingWords" && <h2>{card.prompt}</h2>}
      {card.activityType === "MissingWords"
        ? <MissingWordsInput tokens={card.tokens} values={slots} onChange={setSlots} disabled={feedback !== null} results={missingResults} />
        : <ChallengeInput
            card={card}
            answer={answer}
            chunks={chunks}
            onAnswer={setAnswer}
            onChunks={setChunks}
            locked={feedback !== null}
            allowChoices
            feedbackSourceText={feedback !== null && card.activityType === "VerseBuilder" ? card.answerText : undefined}
          />}
      {feedback === null
        ? <div className="ds-button-row">
            <Button data-testid="sampler-check" disabled={!cardIsAnswered(card, answer, chunks, slots)}
              onClick={() => setFeedback(cardIsCorrect(card, answer, chunks, slots))}>
              Check answer
            </Button>
            <Button variant="secondary" data-testid="sampler-skip" onClick={() => onFinish(false)}>Skip the demo</Button>
          </div>
        : <div style={{ marginTop: "var(--er-space-4)", display: "grid", gap: "var(--er-space-3)" }}>
            <Notice tone={feedback ? "success" : "info"} data-testid="sampler-feedback">
              {feedback
                ? "That's it — well recalled!"
                : `Not quite — the answer is: ${card.answerText}`}
            </Notice>
            <div className="ds-button-row" style={{ marginTop: 0 }}>
              <Button data-testid="sampler-next" onClick={next}>
                {last ? "Finish the demo" : "Next activity"}
              </Button>
              {!last && <Button variant="secondary" data-testid="sampler-skip" onClick={() => onFinish(false)}>Skip the demo</Button>}
            </div>
          </div>}
    </Panel>
  );
}
