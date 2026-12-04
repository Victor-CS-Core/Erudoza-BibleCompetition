import { useState } from "react";
import { Button, Notice, Panel } from "../../components/ui";
import type { GuestSamplerCard, GuestSamplerData } from "../../api/guest";
import { MissingWordsInput } from "../student/MissingWordsInput";
import { ChallengeInput } from "../student/ChallengeInput";
import { academyActivityName } from "../student/academyTracks";

/**
 * Task 3B — the guest activity sampler. After the sample questions, a guest
 * tries one card of each study activity type, all generated from the
 * labelled public-domain KJV demo passage. Rendering reuses the signed-in
 * study inputs (MissingWordsInput for Fill in the Blank, ChallengeInput —
 * which wraps VerseBuilderInput — for the rest); checking happens on this
 * device against the served answer text, exactly like the sample
 * questions. Nothing here is submitted or saved.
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
  const [started, setStarted] = useState(false);
  const [index, setIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [chunks, setChunks] = useState<number[]>([]);
  const [slots, setSlots] = useState<Record<number, string>>({});
  const [feedback, setFeedback] = useState<boolean | null>(null);

  if (!started) {
    return (
      <Panel>
        <h2>Try every activity type</h2>
        <Notice tone="info" data-testid="sampler-demo-label">{sampler.passage.label}</Notice>
        <div data-testid="sampler-passage">
          {sampler.passage.verses.map((verse) => (
            <p key={verse.citation} className="er-scripture">
              <strong>{verse.citation}</strong> — {verse.text}
            </p>
          ))}
        </div>
        <p>Five quick cards — one of each kind of practice waiting inside Erudoza. Answers are checked on this device; nothing is saved.</p>
        <Button data-testid="sampler-start" onClick={() => setStarted(true)}>Start the sampler</Button>
        <Button variant="secondary" data-testid="sampler-skip" onClick={() => onFinish(false)}>Skip the sampler</Button>
      </Panel>
    );
  }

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
        ? <Button className="mt-4" data-testid="sampler-check" disabled={!cardIsAnswered(card, answer, chunks, slots)}
            onClick={() => setFeedback(cardIsCorrect(card, answer, chunks, slots))}>
            Check answer
          </Button>
        : <div style={{ marginTop: "var(--er-space-4)", display: "grid", gap: "var(--er-space-3)" }}>
            <Notice tone={feedback ? "success" : "info"} data-testid="sampler-feedback">
              {feedback
                ? "That's it — well recalled!"
                : `Not quite — the answer is: ${card.answerText}`}
            </Notice>
            <Button data-testid="sampler-next" onClick={next}>
              {last ? "Finish the quest" : "Next activity"}
            </Button>
          </div>}
    </Panel>
  );
}
