import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import { lifecycleApi } from "../../api/lifecycle";
import { ToastProvider } from "../../components/ui";
import { BookAssignmentEditor } from "./BookAssignmentEditor";

vi.mock("../../api/client", () => ({ api: { library: vi.fn(), sourceUnits: vi.fn(), seasonScope: vi.fn(), assignments: vi.fn(), myAssignments: vi.fn(), assign: vi.fn(), assignMyself: vi.fn(), setDifficulty: vi.fn(), setMyDifficulty: vi.fn(), setMyAssignmentRole: vi.fn(), removeMyAssignment: vi.fn() } }));
vi.mock("../../api/lifecycle", () => ({ lifecycleApi: { removeAssignment: vi.fn(), setAssignmentRole: vi.fn() } }));
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ me: { organizationId: "org-1", userId: "coach", displayName: "Coach", kind: "Adult", role: "Owner" } }) }));
vi.mock("../profile/ProfileAvatar", () => ({ ProfileAvatar: () => null }));

const season = { id: "season-1", organizationId: "org-1", name: "Daniel 2026", yearLabel: "2026", status: "Active", ruleProfileKey: "PBE_STYLE_V1", ruleProfileVersion: 1, startDate: null, targetCompetitionDate: null, scopeUnitCount: 18, assignmentCount: 1 } as never;
const savedAssignment = { id: "a1", studentUserId: "student-1", contentPackId: "eph", type: "RequiredCoverage", bookKey: "EPH", startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 3, difficulty: "Standard" as const, studentDisplayName: "Daniel Student" };

function mount() {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><MemoryRouter><ToastProvider><BookAssignmentEditor season={season} studentId="student-1" name="Daniel Student" /></ToastProvider></MemoryRouter></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.library).mockResolvedValue({ translationId: "nkjv", translationName: "New King James Version", version: 1, books: [{ contentPackId: "eph", bookKey: "EPH", name: "Ephesians", verseCount: 18, chapters: [1, 2, 3, 4, 5, 6].map(number => ({ number, verses: [1, 2, 3] })) }] } as never);
  vi.mocked(api.seasonScope).mockResolvedValue({ contentPackId: "eph", includes: [{ bookKey: "EPH", startChapter: 1, startVerse: 1, endChapter: 6, endVerse: 3 }], excludes: [] } as never);
  vi.mocked(api.assignments).mockResolvedValue([savedAssignment] as never);
  vi.mocked(api.myAssignments).mockResolvedValue([savedAssignment] as never);
  vi.mocked(lifecycleApi.setAssignmentRole).mockResolvedValue(undefined as never);
  vi.mocked(api.setDifficulty).mockResolvedValue({ difficulty: "Advanced" } as never);
});

describe("KRONO-83 Plan settings", () => {
  it("shows the simplified two-role choices, with a saved Required coverage plan reading as Required", async () => {
    mount();
    const role = await screen.findByLabelText("Assignment role");
    expect(within(role as HTMLSelectElement).getAllByRole("option").map(option => option.textContent)).toEqual(["Required", "Optional review"]);
    expect(role).toHaveValue("Required");
  });

  it("enables Save on a role change alone and applies it to the saved assignments without assigning chapters", async () => {
    mount();
    const role = await screen.findByLabelText("Assignment role");
    const save = screen.getByRole("button", { name: "Save assignments" });
    expect(save).toBeDisabled();
    fireEvent.change(role, { target: { value: "Optional" } });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(lifecycleApi.setAssignmentRole).toHaveBeenCalledWith("org-1", "season-1", "a1", "OptionalReview", expect.anything()));
    expect(api.assign).not.toHaveBeenCalled();
  });

  it("lets a coach edit training difficulty in place and save it on its own", async () => {
    mount();
    const difficulty = await screen.findByLabelText("Training difficulty");
    expect(difficulty.tagName).toBe("SELECT");
    expect(difficulty).toHaveValue("Standard");
    fireEvent.change(difficulty, { target: { value: "Advanced" } });
    fireEvent.click(screen.getByRole("button", { name: "Save difficulty" }));
    await waitFor(() => expect(api.setDifficulty).toHaveBeenCalledWith("org-1", "season-1", "student-1", "Advanced", expect.anything()));
  });
});
