import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SampleQuestionsPage } from "./SampleQuestionsPage";
import { SAMPLE_SEASONS } from "./sampleBooks";
import { fetchPublicSamples, PublicSamplesNotFound, type PublicSample } from "../../api/publicSamples";

// Signed-out visitor: the page must render without any account session.
vi.mock("../../auth/AuthContext", () => ({
  useAuth: () => ({ me: null, loading: false, error: null, refresh: vi.fn() }),
}));
vi.mock("../../api/publicSamples", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../api/publicSamples")>();
  return { ...original, fetchPublicSamples: vi.fn() };
});

const fetchMock = vi.mocked(fetchPublicSamples);

const sample = (id: string, citation: string, questionText: string, acceptedAnswerText: string): PublicSample => ({
  id, book: "Mark", chapter: 1, citation, questionText, acceptedAnswerText,
});

function renderPage(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/try/:season/:book" element={<SampleQuestionsPage />} />
        <Route path="/signup" element={<h1>Create your club</h1>} />
        <Route path="/login" element={<h1>Account sign in</h1>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("sampleBooks slug map (client side of the worker agreement)", () => {
  it("pins the canonical season/book list", () => {
    expect(SAMPLE_SEASONS).toEqual([
      {
        slug: "pbe-2027",
        books: [
          { slug: "mark", name: "Mark" },
          { slug: "1-peter", name: "1 Peter" },
          { slug: "2-peter", name: "2 Peter" },
          { slug: "1-john", name: "1 John" },
          { slug: "2-john", name: "2 John" },
          { slug: "3-john", name: "3 John" },
        ],
      },
    ]);
  });
});

describe("SampleQuestionsPage", () => {
  beforeEach(() => { fetchMock.mockReset(); });

  it("renders without auth and shows the book's questions with citations", async () => {
    fetchMock.mockResolvedValue({
      season: "pbe-2027", book: "Mark",
      samples: [sample("q1", "Mark 1:1", "Whose gospel does Mark open with?", "The Son of God")],
    });
    renderPage("/try/pbe-2027/mark");
    expect(await screen.findByText("Whose gospel does Mark open with?")).toBeInTheDocument();
    expect(screen.getByText("Mark 1:1")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Sample questions · Mark");
    expect(fetchMock).toHaveBeenCalledWith("pbe-2027", "mark");
  });

  it("carries exactly one coach sign-up CTA", async () => {
    fetchMock.mockResolvedValue({
      season: "pbe-2027", book: "Mark",
      samples: [sample("q1", "Mark 1:1", "Whose gospel does Mark open with?", "The Son of God")],
    });
    renderPage("/try/pbe-2027/mark");
    await screen.findByText("Whose gospel does Mark open with?");
    const ctas = screen.getAllByRole("link").filter(link => link.getAttribute("href") === "/signup");
    expect(ctas).toHaveLength(1);
    expect(ctas[0]).toHaveTextContent("Create your club");
  });

  it("keeps the accepted answer behind a reveal", async () => {
    fetchMock.mockResolvedValue({
      season: "pbe-2027", book: "Mark",
      samples: [sample("q1", "Mark 1:1", "Whose gospel does Mark open with?", "The Son of God")],
    });
    renderPage("/try/pbe-2027/mark");
    await screen.findByText("Whose gospel does Mark open with?");
    expect(screen.queryByText(/The Son of God/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reveal answer" }));
    expect(screen.getByText(/The Son of God/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Hide answer" }));
    expect(screen.queryByText(/The Son of God/)).not.toBeInTheDocument();
  });

  it("renders the not-found treatment for an unknown slug pair without fetching", async () => {
    renderPage("/try/pbe-2027/genesis");
    expect(await screen.findByText("This page isn’t available")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders the not-found treatment when the API answers 404", async () => {
    fetchMock.mockRejectedValue(new PublicSamplesNotFound());
    renderPage("/try/pbe-2027/mark");
    expect(await screen.findByText("This page isn’t available")).toBeInTheDocument();
  });

  it("shows the honest preparing state, with the single CTA, when no samples are flagged yet", async () => {
    fetchMock.mockResolvedValue({ season: "pbe-2027", book: "Mark", samples: [] });
    renderPage("/try/pbe-2027/mark");
    expect(await screen.findByText(/are being prepared/)).toBeInTheDocument();
    const ctas = screen.getAllByRole("link").filter(link => link.getAttribute("href") === "/signup");
    expect(ctas).toHaveLength(1);
  });
});
