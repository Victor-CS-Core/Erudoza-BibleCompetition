import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GuestPage } from "./GuestPage";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const sampler = {
  passage: {
    citation: "Psalm 23:1–3",
    translation: "King James Version (public domain)",
    label: "Demo passage — King James Version (public domain). Try each activity type; PBE uses the NKJV, which is why full passages stay inside signed-in Erudoza.",
    verses: [{ citation: "Psalm 23:1", text: "The LORD is my shepherd; I shall not want." }],
  },
  cards: [
    {
      id: "demo-truefalse", sessionId: "demo", activityType: "TrueFalse", citation: "Psalm 23:1",
      prompt: "According to Psalm 23:1, is this the beginning of the verse? The LORD is my",
      tokens: [], sequence: 1, total: 1, choices: null, answerText: "True", hiddenWords: null,
    },
  ],
};

async function defaultFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = String(input);
  if (url.endsWith("/api/v1/guest/sessions") && init?.method === "POST") {
    return jsonResponse({ playerCode: "GUEST2345", expiresAt: new Date(Date.now() + 3600_000).toISOString() }, 201);
  }
  if (url.endsWith("/api/v1/guest/sampler")) {
    if ((init?.headers as Record<string, string>)?.Authorization !== "Bearer GUEST2345") return jsonResponse({ title: "denied" }, 401);
    return jsonResponse(sampler);
  }
  throw new Error(`Unexpected fetch ${url}`);
}

const fetchMock = vi.fn(defaultFetch);

function renderGuest() {
  const router = createMemoryRouter(
    [
      { path: "/guest", element: <GuestPage /> },
      { path: "/signup", element: <p>coach sign up</p> },
    ],
    { initialEntries: ["/guest"] },
  );
  render(<RouterProvider router={router} />);
  return router;
}

describe("GuestPage activity demo (KRONO-12: sampler first, no upfront questions)", () => {
  beforeEach(() => {
    sessionStorage.clear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(defaultFetch);
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("starts a guest session and lands directly on the first activity card — no questions, no account form", async () => {
    renderGuest();
    expect(await screen.findByTestId("sampler-activity-name")).toHaveTextContent("True/False");
    expect(screen.queryByTestId("guest-question")).not.toBeInTheDocument();
    expect(screen.queryByTestId("guest-answer")).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/email or username/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("guest-code")).toHaveTextContent("GUEST2345");
    const sessionCalls = fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/guest/sessions") && init?.method === "POST");
    expect(sessionCalls).toHaveLength(1);
    // The demo never fetches the old sample-questions endpoint.
    const questionCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/guest/questions"));
    expect(questionCalls).toHaveLength(0);
  });

  it("shows the progress-isn't-saved notice in the demo session", async () => {
    renderGuest();
    expect(await screen.findByTestId("guest-notice")).toHaveTextContent(/progress isn't saved/i);
  });

  it("shows the KJV demo labelling on the first screen", async () => {
    renderGuest();
    expect(await screen.findByTestId("sampler-demo-label")).toHaveTextContent(/Demo passage — King James Version \(public domain\)/);
  });

  it("reuses a stored player code instead of issuing a new one", async () => {
    sessionStorage.setItem("erudoza.guest.playerCode", "GUEST2345");
    sessionStorage.setItem("erudoza.guest.expiresAt", new Date(Date.now() + 3600_000).toISOString());
    renderGuest();
    expect(await screen.findByTestId("sampler-activity-name")).toHaveTextContent("True/False");
    const sessionCalls = fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/guest/sessions") && init?.method === "POST");
    expect(sessionCalls).toHaveLength(0);
  });

  it("credits all five activity types in the finish copy when the guest completes the demo", async () => {
    renderGuest();
    await screen.findByTestId("sampler-activity-name");
    fireEvent.click(await screen.findByTestId("true-false-true"));
    fireEvent.click(screen.getByTestId("sampler-check"));
    fireEvent.click(await screen.findByTestId("sampler-next"));
    expect(await screen.findByText(/Demo complete/)).toBeInTheDocument();
    expect(screen.getByText(/You tried all five activity types/)).toBeInTheDocument();
    expect(screen.queryByText(/sample questions/i)).not.toBeInTheDocument();
  });

  it("keeps the plain finish copy when the guest skips the demo", async () => {
    renderGuest();
    await screen.findByTestId("sampler-activity-name");
    fireEvent.click(screen.getByTestId("sampler-skip"));
    expect(await screen.findByText(/Demo complete/)).toBeInTheDocument();
    expect(screen.getByText(/Ready for the full adventure\?/)).toBeInTheDocument();
    expect(screen.queryByText(/sample questions/i)).not.toBeInTheDocument();
  });

  it("lets a finished guest play the demo again without reloading", async () => {
    renderGuest();
    await screen.findByTestId("sampler-activity-name");
    fireEvent.click(screen.getByTestId("sampler-skip"));
    expect(await screen.findByText(/Demo complete/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("guest-replay"));
    // Back at card 1 (this fixture's only card is True/False), label restored.
    expect(await screen.findByTestId("sampler-activity-name")).toHaveTextContent("True/False");
    expect(screen.getByTestId("sampler-demo-label")).toBeInTheDocument();
  });

  it("shows a retry on the empty-demo state instead of a dead end", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/api/v1/guest/sessions") && init?.method === "POST") {
        return jsonResponse({ playerCode: "GUEST2345", expiresAt: new Date(Date.now() + 3600_000).toISOString() }, 201);
      }
      if (url.endsWith("/api/v1/guest/sampler")) return jsonResponse({ ...sampler, cards: [] });
      throw new Error(`Unexpected fetch ${url}`);
    });
    renderGuest();
    expect(await screen.findByText(/isn't ready yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.queryByTestId("sampler-activity-name")).not.toBeInTheDocument();
  });

  it("offers only the existing coach sign-up path at the end of the demo", async () => {
    renderGuest();
    await screen.findByTestId("sampler-activity-name");
    fireEvent.click(screen.getByTestId("sampler-skip"));
    const cta = await screen.findByTestId("guest-coach-cta");
    expect(cta).toHaveAttribute("href", "/signup");
  });
});
