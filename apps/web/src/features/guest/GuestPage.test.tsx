import { fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GuestPage } from "./GuestPage";

const questions = [
  { id: "q1", book: "Daniel", chapter: 1, citation: "Daniel 1:8", questionText: "What did Daniel purpose in his heart?", acceptedAnswerText: "Not to defile himself" },
  { id: "q2", book: "Daniel", chapter: 1, citation: "Daniel 1:15", questionText: "How did the four friends look after ten days?", acceptedAnswerText: "Healthier and better nourished" },
];

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/api/v1/guest/sessions") && init?.method === "POST") {
    return jsonResponse({ playerCode: "GUEST2345", expiresAt: new Date(Date.now() + 3600_000).toISOString() }, 201);
  }
  if (url.endsWith("/api/v1/guest/questions")) {
    if ((init?.headers as Record<string, string>)?.Authorization !== "Bearer GUEST2345") return jsonResponse({ title: "denied" }, 401);
    return jsonResponse({ questions });
  }
  throw new Error(`Unexpected fetch ${url}`);
});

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

describe("GuestPage sample quest", () => {
  beforeEach(() => {
    sessionStorage.clear();
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("starts a guest session and reaches the first sample question with no account form", async () => {
    renderGuest();
    expect(await screen.findByTestId("guest-question")).toHaveTextContent("What did Daniel purpose in his heart?");
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/email or username/i)).not.toBeInTheDocument();
    expect(screen.getByTestId("guest-code")).toHaveTextContent("GUEST2345");
    const sessionCalls = fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/guest/sessions") && init?.method === "POST");
    expect(sessionCalls).toHaveLength(1);
  });

  it("shows the progress-isn't-saved notice in the sample session", async () => {
    renderGuest();
    expect(await screen.findByTestId("guest-notice")).toHaveTextContent(/progress isn't saved/i);
  });

  it("checks an answer on the spot and moves to the next question", async () => {
    renderGuest();
    await screen.findByTestId("guest-question");
    fireEvent.change(screen.getByTestId("guest-answer"), { target: { value: "not to defile himself" } });
    fireEvent.click(screen.getByTestId("guest-check"));
    expect(await screen.findByTestId("guest-feedback")).toHaveTextContent(/that's it/i);
    fireEvent.click(screen.getByTestId("guest-next"));
    expect(await screen.findByTestId("guest-question")).toHaveTextContent("How did the four friends look after ten days?");
  });

  it("reuses a stored player code instead of issuing a new one", async () => {
    sessionStorage.setItem("erudoza.guest.playerCode", "GUEST2345");
    sessionStorage.setItem("erudoza.guest.expiresAt", new Date(Date.now() + 3600_000).toISOString());
    renderGuest();
    expect(await screen.findByTestId("guest-question")).toHaveTextContent("What did Daniel purpose in his heart?");
    const sessionCalls = fetchMock.mock.calls.filter(([url, init]) => String(url).endsWith("/guest/sessions") && init?.method === "POST");
    expect(sessionCalls).toHaveLength(0);
  });

  it("offers only the existing coach sign-up path at the end of the sample", async () => {
    renderGuest();
    await screen.findByTestId("guest-question");
    fireEvent.change(screen.getByTestId("guest-answer"), { target: { value: "Not to defile himself" } });
    fireEvent.click(screen.getByTestId("guest-check"));
    fireEvent.click(await screen.findByTestId("guest-next"));
    await screen.findByText(/How did the four friends look/);
    fireEvent.change(screen.getByTestId("guest-answer"), { target: { value: "Healthier and better nourished" } });
    fireEvent.click(screen.getByTestId("guest-check"));
    fireEvent.click(await screen.findByTestId("guest-next"));
    const cta = await screen.findByTestId("guest-coach-cta");
    expect(cta).toHaveAttribute("href", "/signup");
  });
});
