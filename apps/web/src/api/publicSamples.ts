import { apiUrl } from "./url";

/**
 * Public sample questions (Combined Plan Task 16). The endpoint is
 * unauthenticated and serves only the curated public set — the same served
 * shape as the guest questions ({ id, book, chapter, citation,
 * questionText, acceptedAnswerText }); Scripture evidence is never part of
 * it. Kept separate from the session-based `request` helper in client.ts:
 * no credentials are sent on this surface.
 */
export interface PublicSample {
  id: string;
  book: string;
  chapter: number;
  citation: string;
  questionText: string;
  acceptedAnswerText: string;
}

export interface PublicSamplesPage {
  season: string;
  book: string;
  samples: PublicSample[];
}

export class PublicSamplesNotFound extends Error {
  constructor() {
    super("Sample page not found.");
    this.name = "PublicSamplesNotFound";
  }
}

export async function fetchPublicSamples(season: string, book: string): Promise<PublicSamplesPage> {
  const query = new URLSearchParams({ season, book });
  const response = await fetch(apiUrl(`/api/v1/public/samples?${query.toString()}`));
  if (response.status === 404) throw new PublicSamplesNotFound();
  if (!response.ok) throw new Error("Could not load the sample questions. Please try again.");
  return (await response.json()) as PublicSamplesPage;
}
