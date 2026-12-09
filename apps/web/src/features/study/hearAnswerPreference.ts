import { useState } from 'react';

/** KRONO-4 Task 9: the hear-the-answer preference is per client device
 * (a team room has several devices; each one decides for itself), default
 * OFF, persisted in localStorage. */
export const HEAR_ANSWER_STORAGE_KEY = 'erudoza:hear-answer';

export function useHearAnswerPreference(): { on: boolean; toggle: () => void } {
  const [on, setOn] = useState(() => { try { return localStorage.getItem(HEAR_ANSWER_STORAGE_KEY) === '1'; } catch { return false; } });
  const toggle = () => setOn(value => { const next = !value; try { localStorage.setItem(HEAR_ANSWER_STORAGE_KEY, next ? '1' : '0'); } catch { /* preference just won't persist */ } return next; });
  return { on, toggle };
}
