import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PbePublicSampleFlag } from "./PbePublicSampleFlag";
import { pbeApi, type PbeAuthorQuestion } from "../../api/practice";

vi.mock("../../api/practice", () => ({ pbeApi: { flagPublicSample: vi.fn() } }));
const flagMock = vi.mocked(pbeApi.flagPublicSample);

const question = {
  id: "q-1", version: 1, reference: "Mark 3:5", prompt: "What did Jesus ask the man to do?",
  parts: [{ targetId: "t", acceptedAnswers: ["Stretch out your hand"], points: 1 }],
} as unknown as PbeAuthorQuestion;

function renderFlag() {
  return render(<MemoryRouter><PbePublicSampleFlag question={question} org="org-1" season="season-1" /></MemoryRouter>);
}

describe("PbePublicSampleFlag", () => {
  beforeEach(() => { flagMock.mockReset(); });

  it("offers the canonical book list as a select — never free text — with chapter and citation prefilled from the reference", () => {
    renderFlag();
    fireEvent.click(screen.getByText("Flag as public sample"));
    const bookSelect = screen.getByLabelText("Sample book");
    expect(bookSelect.tagName).toBe("SELECT");
    expect([...bookSelect.querySelectorAll("option")].map(o => o.textContent)).toEqual([
      "Choose a book", "Mark", "1 Peter", "2 Peter", "1 John", "2 John", "3 John",
    ]);
    expect(screen.getByLabelText("Sample chapter")).toHaveValue(3);
    expect(screen.getByLabelText("Sample citation")).toHaveValue("Mark 3:5");
  });

  it("flags with the canonical book name and confirms with a link to the public page", async () => {
    flagMock.mockResolvedValue({ id: "s1", book: "Mark", chapter: 3, citation: "Mark 3:5" });
    renderFlag();
    fireEvent.click(screen.getByText("Flag as public sample"));
    fireEvent.change(screen.getByLabelText("Sample book"), { target: { value: "mark" } });
    fireEvent.click(screen.getByRole("button", { name: "Flag this question" }));
    expect(await screen.findByText(/Flagged as a public sample for Mark/)).toBeInTheDocument();
    expect(flagMock).toHaveBeenCalledWith({ orgId: "org-1", seasonId: "season-1", questionId: "q-1", book: "Mark", chapter: 3, citation: "Mark 3:5" });
    expect(screen.getByRole("link", { name: /View the public sample page/ })).toHaveAttribute("href", "/try/pbe-2027/mark");
  });

  it("surfaces the endpoint's error verbatim", async () => {
    flagMock.mockRejectedValue(new Error("Only single-part short-answer questions can be flagged as public samples."));
    renderFlag();
    fireEvent.click(screen.getByText("Flag as public sample"));
    fireEvent.change(screen.getByLabelText("Sample book"), { target: { value: "mark" } });
    fireEvent.click(screen.getByRole("button", { name: "Flag this question" }));
    expect(await screen.findByText("Only single-part short-answer questions can be flagged as public samples.")).toBeInTheDocument();
  });
});
