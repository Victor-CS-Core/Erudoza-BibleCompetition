import { useState } from "react";
import dictionary from "./word-helper-dictionary.json";
import "./word-help.css";

/** Word helper (On-Device AI Feasibility Plan, Phase A — no model).
 * A small, human-reviewed dictionary of hard words from the season's
 * assigned books. Per the plan's honesty ruling, marked words appear ONLY
 * in reading contexts (the Scripture reader's browse/search views) — never
 * in the focused card passage or anywhere in from-memory practice, where a
 * definition would be a hint. Only dictionary words are marked. */

export type WordHelpEntry = { en: string; es: string };

const ENTRIES = new Map<string, WordHelpEntry>(
  Object.entries((dictionary as { entries: Record<string, WordHelpEntry> }).entries),
);

export function wordHelpEntry(word: string): WordHelpEntry | undefined {
  return ENTRIES.get(word.toLocaleLowerCase());
}

const WORD_RE = /[A-Za-z]+(?:'[A-Za-z]+)?/g;

/** Render verse text with dictionary words as quiet tappable buttons.
 * Everything else stays plain text, punctuation untouched. */
export function WordHelpText({ text, onWord }: { text: string; onWord: (word: string, entry: WordHelpEntry) => void }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const match of text.matchAll(WORD_RE)) {
    const word = match[0];
    const entry = wordHelpEntry(word);
    if (!entry) continue;
    if (match.index > last) parts.push(text.slice(last, match.index));
    parts.push(
      <button key={key++} type="button" className="word-help-word" onClick={() => onWord(word.toLocaleLowerCase(), entry)}>
        {word}
      </button>,
    );
    last = match.index + word.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/** The definition card shown when a marked word is tapped. One card at a
 * time, inline above the verses — no new screen, per the plan's UX rule. */
export function WordHelpCard({ word, entry, onClose }: { word: string; entry: WordHelpEntry; onClose: () => void }) {
  return <div className="word-help-card" role="note" aria-label={`Word help for ${word}`}>
    <div className="word-help-card-head">
      <strong>{word}</strong>
      <button type="button" className="word-help-close" aria-label="Close word help" onClick={onClose}>×</button>
    </div>
    <p>{entry.en}</p>
    <p className="word-help-es" lang="es">{entry.es}</p>
  </div>;
}

/** State hook for a passage list: which word's card is open, if any. */
export function useWordHelp() {
  const [selected, setSelected] = useState<{ word: string; entry: WordHelpEntry } | null>(null);
  return {
    selected,
    show: (word: string, entry: WordHelpEntry) => setSelected({ word, entry }),
    close: () => setSelected(null),
  };
}
