import type { ChallengeCard } from "../../api/types";
import { Button, Input, Textarea } from "../../components/ui";
import { VerseBuilderInput } from "./VerseBuilderInput";

/**
 * The answer input for every study activity type except Fill in the Blank
 * (which has MissingWordsInput): Verse Builder chunk picking, True/False
 * buttons, Reference Match choices or typed reference, and the What Comes
 * Next textarea. Extracted from StudyPage so the guest activity sampler
 * (Task 3B) can reuse the exact same controls without bundling the whole
 * study page into the public guest route.
 */
export function ChallengeInput({
  card,
  answer,
  chunks,
  onAnswer,
  onChunks,
  locked,
  allowChoices,
  feedbackSourceText,
}: {
  card: ChallengeCard;
  answer: string;
  chunks: number[];
  onAnswer: (value: string) => void;
  onChunks: (ids: number[]) => void;
  locked: boolean;
  allowChoices: boolean;
  feedbackSourceText?: string;
}) {
  if (card.activityType === "VerseBuilder") {
    return <VerseBuilderInput tokens={card.tokens} selected={chunks} onChange={onChunks} disabled={locked} feedbackSourceText={feedbackSourceText}/>;
  }

  if (card.activityType === "TrueFalse") {
    return (
      <div className="mt-6 flex flex-wrap gap-3" aria-label="True or false">
        {["True", "False"].map((choice) => (
          <Button
            key={choice}
            type="button"
            data-testid={`true-false-${choice.toLowerCase()}`}
            variant={answer === choice ? "primary" : "secondary"}
            aria-pressed={answer === choice}
            onClick={() => onAnswer(choice)}
            disabled={locked}
          >
            {choice}
          </Button>
        ))}
      </div>
    );
  }

  if (allowChoices && card.choices && card.choices.length > 0) {
    return (
      <fieldset className="mt-6">
        <legend className="text-sm font-medium">Choose the reference</legend>
        <div className="mt-3 space-y-2">
          {card.choices.map((choice) => (
            <label key={choice} className="student-answer-choice">
              <Input type="radio" name="reference" value={choice} checked={answer === choice} onChange={() => onAnswer(choice)} disabled={locked} />
              <span>{choice}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }

  return (
    <label className="mt-6 block text-sm font-medium">
      {card.activityType === "WhatComesNext"
        ? "Type the next verse"
        : card.activityType === "ReferenceMatch"
          ? "Type the reference"
          : "Type your answer"}
      {card.activityType === "ReferenceMatch" ? <Input
        data-testid="missing-words-answer"
        className="mt-2 w-full"
        value={answer}
        placeholder="Book chapter:verse"
        autoComplete="off"
        onChange={(event) => onAnswer(event.target.value)}
        disabled={locked}
      /> : <Textarea
        data-testid="missing-words-answer"
        className="mt-2 w-full"
        rows={card.activityType === "WhatComesNext" ? 4 : 3}
        value={answer}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onAnswer(event.target.value)}
        disabled={locked}
      />}
    </label>
  );
}
