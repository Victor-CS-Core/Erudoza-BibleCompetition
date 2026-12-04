import { apiUrl } from "./url";

/** Bounded guest access (Task 3): sample questions only. The player code is
 *  a guest credential, never an account session — it is sent as a Bearer
 *  token to the guest endpoints only and is never stored in a cookie. */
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
