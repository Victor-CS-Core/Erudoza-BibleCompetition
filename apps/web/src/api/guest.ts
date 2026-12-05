import { apiUrl } from "./url";

/** Bounded guest access: the player code is a guest credential, never an
 *  account session — it is sent as a Bearer token to the guest endpoints
 *  only and is never stored in a cookie. Since KRONO-12 the guest demo is
 *  the activity sampler below; fetchGuestQuestions is retained deliberately
 *  for the still-live /guest/questions compatibility endpoint (the guest
 *  page no longer calls it). */
export interface GuestQuestion {
  id: string;
  book: string;
  chapter: number;
  citation: string;
  questionText: string;
  acceptedAnswerText: string;
}

export interface GuestSession {
  playerCode: string;
  expiresAt: string;
}

export async function startGuestSession(): Promise<GuestSession> {
  const response = await fetch(apiUrl("/api/v1/guest/sessions"), { method: "POST" });
  if (!response.ok) throw new Error("Could not start a guest quest. Please try again.");
  return (await response.json()) as GuestSession;
}

export async function fetchGuestQuestions(playerCode: string): Promise<GuestQuestion[]> {
  const response = await fetch(apiUrl("/api/v1/guest/questions"), {
    headers: { Authorization: `Bearer ${playerCode}` },
  });
  if (response.status === 401) throw new Error("GUEST_EXPIRED");
  if (!response.ok) throw new Error("Could not load the sample questions. Please try again.");
  const body = (await response.json()) as { questions: GuestQuestion[] };
  return body.questions;
}

/** Task 3B activity sampler: one card per study activity type, generated
 *  server-side from a labelled public-domain KJV demo passage. The card
 *  shape mirrors the signed-in study card DTO; `answerText` (and
 *  `hiddenWords` for Fill in the Blank) ride along so checking happens on
 *  this device — the same pattern as the sample questions above. A sampler
 *  attempt is never sent anywhere and writes nothing. */
export interface GuestSamplerCard {
  id: string;
  sessionId: string;
  activityType: string;
  citation: string;
  prompt: string;
  tokens: { display: string; hidden: boolean; index: number }[];
  sequence: number;
  total: number;
  choices?: string[] | null;
  answerText: string;
  hiddenWords?: string[] | null;
}

export interface GuestSamplerData {
  passage: {
    citation: string;
    translation: string;
    label: string;
    verses: { citation: string; text: string }[];
  };
  cards: GuestSamplerCard[];
}

export async function fetchGuestSampler(playerCode: string): Promise<GuestSamplerData> {
  const response = await fetch(apiUrl("/api/v1/guest/sampler"), {
    headers: { Authorization: `Bearer ${playerCode}` },
  });
  if (response.status === 401) throw new Error("GUEST_EXPIRED");
  if (!response.ok) throw new Error("Could not load the activity sampler. Please try again.");
  return (await response.json()) as GuestSamplerData;
}
