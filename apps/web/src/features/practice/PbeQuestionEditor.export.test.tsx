import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { pbeApi } from "../../api/practice";
import { PbeQuestionEditor } from "./PbeQuestionEditor";
import { ToastProvider } from "../../components/ui";

// Task 16/17 surface tests: export selection lives on published-head rows
// only and survives "Load more" pagination; the public-sample flag control
// appears on the published-head row only, and only for the master admin.
const head1 = { id: "row-1", seasonId: "season", published: true, publishedHeadVersion: 1, question: { id: "q-head-1", version: 1, contentPackId: "pack", sourceUnitId: "source", sourceUnitIds: ["source"], sourceKind: "Scripture", reference: "GEN 1:1", evidence: "Alpha", kind: "ShortAnswer", prompt: "Head question one", ordered: false, parts: [{ targetId: "t", acceptedAnswers: ["Alpha"], points: 1 }] } };
const draft = { id: "row-2", seasonId: "season", published: false, publishedHeadVersion: 1, question: { ...head1.question, id: "q-draft", prompt: "Draft question" } };
const head2 = { id: "row-3", seasonId: "season", published: true, publishedHeadVersion: 2, question: { ...head1.question, id: "q-head-2", version: 2, prompt: "Head question two" } };

vi.mock("../../api/practice", () => ({
  pbeApi: {
    authoring: vi.fn().mockResolvedValue({ sources: [{ id: "source", contentPackId: "pack", citation: "GEN 1:1", canonicalText: "Alpha", sourceKind: "Scripture" }], selectedBookKeys: ["GEN"], members: [], membersNextCursor: null, pbeEnabled: true }),
    bank: vi.fn().mockResolvedValue({ questionCount: 2, targetCount: 1, sourceUnitCount: 1, missingSourceUnitIds: [], singleVariantTargets: 0, uncoveredTargets: 0 }),
    targets: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    questions: vi.fn().mockImplementation((_org: string, _season: string, after = "") =>
      Promise.resolve(after === "" ? { items: [head1, draft], nextCursor: "row-2" } : { items: [head2], nextCursor: null })),
    introductions: vi.fn().mockResolvedValue([]),
    exportPdf: vi.fn(),
    flagPublicSample: vi.fn(),
  },
}));

const countLine = (text: RegExp) => (_: string, el: Element | null) => el?.tagName === "P" && text.test(el.textContent ?? "");

function renderEditor(canFlag: boolean) {
  return render(<QueryClientProvider client={new QueryClient()}><ToastProvider><MemoryRouter>
    <PbeQuestionEditor org="org" season="season" canFlagPublicSamples={canFlag} />
  </MemoryRouter></ToastProvider></QueryClientProvider>);
}

describe("PbeQuestionEditor export selection + flag placement", () => {
  it("puts the export checkbox on published-head rows only, and selection survives Load more", async () => {
    renderEditor(false);
    await screen.findByText("Head question one · v1 · Published version");
    // One head row on page 1; the draft row has no export checkbox.
    expect(screen.getAllByRole("checkbox", { name: "Select for export" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Export for projector/paper" })).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select for export" }));
    expect(await screen.findByText(countLine(/1 published question selected for export/))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export for projector/paper" })).toBeEnabled();
    // Loading the next page adds a second head row; the first selection stays.
    fireEvent.click(screen.getByRole("button", { name: "Load more PBE question versions" }));
    await screen.findByText("Head question two · v2 · Published version");
    const boxes = screen.getAllByRole("checkbox", { name: "Select for export" });
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toBeChecked();
    expect(screen.getByText(countLine(/1 published question selected for export/))).toBeInTheDocument();
    fireEvent.click(boxes[1]);
    expect(await screen.findByText(countLine(/2 published questions selected for export/))).toBeInTheDocument();
  });

  it("shows the public-sample flag control on the published-head row only when the master-admin prop is set", async () => {
    renderEditor(true);
    await screen.findByText("Head question one · v1 · Published version");
    // The summary text appears once: on the head row, not on the draft row.
    expect(screen.getAllByText("Flag as public sample")).toHaveLength(1);
  });

  it("never shows the flag control without the master-admin prop", async () => {
    renderEditor(false);
    await screen.findByText("Head question one · v1 · Published version");
    expect(screen.queryByText("Flag as public sample")).not.toBeInTheDocument();
    expect(vi.mocked(pbeApi.flagPublicSample)).not.toHaveBeenCalled();
  });
});
