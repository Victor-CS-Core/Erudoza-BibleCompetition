import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { api } from "../../api/client";
import type { Season, CoverageStudent, CoachInsightRow } from "../../api/types";
import { AdminHomePage } from "./AdminHomePage";
vi.mock("../../api/client", () => ({ request: vi.fn().mockResolvedValue([]), api: { seasons: vi.fn(), coverage: vi.fn(), engagement: vi.fn(), coachInsights: vi.fn() } }));
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ me: { organizationId: "org", organizationName: "Academy" } }) }));
const season = (id: string, status: string): Season => ({ id, organizationId: "org", name: id, status, yearLabel: "2026", ruleProfileKey: "PBE_STYLE_V1", ruleProfileVersion: 1, startDate: null, targetCompetitionDate: null, scopeUnitCount: 10, assignmentCount: 2 });
const student: CoverageStudent = { studentUserId: "u", displayName: "Daniel", userName: "daniel", assignmentType: "PrimarySpecialist", bookKey: "DAN", startChapter: 1, startVerse: 1, endChapter: 1, endVerse: 10, rangeCount: 1, otherRanges: [], eligibleUnitCount: 10, masteredCount: 7, reviewDueCount: 2, attemptCount: 12 };
const insight = (patch: Partial<CoachInsightRow>): CoachInsightRow => ({ studentId: "u", name: "Daniel", streak: 4, xpThisWeek: 40, practiceDaysThisWeek: 2, lastActiveAtUtc: new Date().toISOString(), level: 2, levelName: "Seeker", honorsEarned: 1, quests: { completedThisWeek: 1, totalThisWeek: 3, rate: 1 / 3 }, seasonId: "active", seasonName: "active", status: "needs-help", reason: "review-overdue", reasonLabel: "Review overdue", eligibleVerseCount: 10, masteredCount: 7, masteryPercent: 70, reviewDueCount: 2, oldestDueAgeDays: 4, attemptCount: 12, bestStreak: 4, daysSinceLastPractice: 0, noScopeNote: null, ...patch });
function home() { render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><AdminHomePage /></MemoryRouter></QueryClientProvider>); }
beforeEach(() => { vi.clearAllMocks(); vi.mocked(api.seasons).mockResolvedValue([season("draft", "Draft"), season("active", "Active")]); vi.mocked(api.coverage).mockResolvedValue({ seasonId: "active", seasonName: "active", seasonStatus: "Active", students: [student] }); vi.mocked(api.coachInsights).mockResolvedValue([insight({})]); });
it("defaults to the active season and shows Coach Insights with real mastery", async () => {
  home(); expect(await screen.findByRole("combobox", { name: "Season" })).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Season" })).toHaveValue("active");
  expect(api.coverage).toHaveBeenCalledWith("org", "active");
  expect(api.coachInsights).toHaveBeenCalledWith("org");
  expect(screen.getByText(/Mastery 70% \(7 of 10 verses\)/)).toBeInTheDocument();
  expect(screen.getByText("Review overdue")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Daniel" })).toHaveAttribute("href", "/admin/students?studentId=u");
});
it("loads the selected season independently", async () => {
  home(); await screen.findByRole("combobox", { name: "Season" });
  fireEvent.change(screen.getByRole("combobox", { name: "Season" }), { target: { value: "draft" } });
  await waitFor(() => expect(api.coverage).toHaveBeenCalledWith("org", "draft"));
  expect(screen.getByTestId("season-status-badge")).toHaveTextContent("Draft");
});
it("counts a student once even with multiple assignments", async () => {
  vi.mocked(api.coverage).mockResolvedValue({ seasonId: "active", seasonName: "active", seasonStatus: "Active", students: [student, { ...student, startChapter: 2 }] });
  home(); expect((await screen.findByText("Assigned students")).parentElement).toHaveTextContent("1Assigned students");
  expect(screen.getByText("Need review").parentElement).toHaveTextContent("1Need review");
});
it("links the Need review stat card to the directory filtered to students who need review", async () => {
  home();
  expect(await screen.findByRole("link", { name: /needs review — open the students who need review/ })).toHaveAttribute("href", "/admin/students?filter=review&seasonId=active");
});

it("links the attention items to their filtered student views", async () => {
  vi.mocked(api.coverage).mockResolvedValue({ seasonId: "active", seasonName: "active", seasonStatus: "Active", students: [student, { ...student, studentUserId: "v", displayName: "Ruth", attemptCount: 0, reviewDueCount: 0 }] });
  home();
  expect(await screen.findByRole("link", { name: /passages due for review/ })).toHaveAttribute("href", "/admin/students?filter=review&seasonId=active");
  expect(screen.getByRole("link", { name: /hasn't started the assigned passage yet/ })).toHaveAttribute("href", "/admin/students?filter=not-started&seasonId=active");
});
it("filters Coach Insights: Ready and All, with On track only under All", async () => {
  vi.mocked(api.coachInsights).mockResolvedValue([
    insight({}),
    insight({ studentId: "v", name: "Ruth", status: "ready", reason: null, reasonLabel: null }),
    insight({ studentId: "w", name: "Noah", status: "on-track", reason: null, reasonLabel: null, masteryPercent: 40, masteredCount: 4 }),
  ]);
  home(); expect(await screen.findByRole("link", { name: "Daniel" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Ruth" })).not.toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Noah" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /Ready \(1\)/ }));
  expect(screen.getByRole("link", { name: "Ruth" })).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Daniel" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: /All \(3\)/ }));
  expect(screen.getByRole("link", { name: "Noah" })).toBeInTheDocument();
  expect(screen.getByText("On track")).toBeInTheDocument();
});
it("jumps from a Coach Insights row to that student's assignments and team quest", async () => {
  home(); expect(await screen.findByRole("link", { name: "Assignments for Daniel" })).toHaveAttribute("href", "/admin/assignments?studentId=u&seasonId=active");
  expect(screen.getByRole("link", { name: "Team quest for Daniel" })).toHaveAttribute("href", "/admin/practice?inviteStudentId=u&inviteStudentName=Daniel#create-event");
});
it("shows the no-scope note for a student with no assigned verses", async () => {
  vi.mocked(api.coachInsights).mockResolvedValue([insight({ status: "on-track", reason: null, reasonLabel: null, masteryPercent: null, eligibleVerseCount: 0, masteredCount: 0, noScopeNote: "No assigned verses yet — add a passage to start this quest." })]);
  home(); fireEvent.click(await screen.findByRole("button", { name: /All \(1\)/ }));
  expect(screen.getByText(/No assigned verses yet/)).toBeInTheDocument();
});
it("joins the streak and last-practiced caption from the Coach Insights payload", async () => {
  vi.mocked(api.coachInsights).mockResolvedValue([
    insight({}),
    insight({ studentId: "v", name: "Ruth", streak: 0, lastActiveAtUtc: null, status: "needs-help", reason: "not-started", reasonLabel: "Not started yet" }),
  ]);
  home(); await screen.findByTestId("coach-insights");
  expect(await screen.findByText(/Streak 4 · practiced today/)).toBeInTheDocument();
  expect(screen.getByText(/No practice yet/)).toBeInTheDocument();
});
it("shows no percentage for an empty scope", async () => {
  vi.mocked(api.coachInsights).mockResolvedValue([insight({ masteryPercent: null, eligibleVerseCount: 0, masteredCount: 0 })]);
  home(); const panel = await screen.findByTestId("coach-insights"); expect(await within(panel).findByText(/No mastery yet/)).toBeInTheDocument(); expect(within(panel).queryByText(/Mastery \d+%/)).not.toBeInTheDocument();
});
it("preserves create-season access with an empty account", async () => {
  vi.mocked(api.seasons).mockResolvedValue([]); home();
  expect(await screen.findByText(/No seasons yet/)).toBeInTheDocument(); expect(screen.getByTestId("create-season")).toHaveAttribute("href", "/admin/seasons/new"); expect(api.coverage).not.toHaveBeenCalled();
});
it("does not render zero progress after a coverage failure", async () => {
  vi.mocked(api.coverage).mockRejectedValue(new Error("offline")); home();
  expect(await screen.findByRole("alert")).toHaveTextContent("could not load"); expect(screen.queryByRole("table")).not.toBeInTheDocument();
});
it("counts a student once in the not-started attention item even with multiple unstarted assignments", async () => {
  vi.mocked(api.coverage).mockResolvedValue({ seasonId: "active", seasonName: "active", seasonStatus: "Active", students: [{ ...student, attemptCount: 0 }, { ...student, startChapter: 2, attemptCount: 0 }] });
  home(); await screen.findByRole("combobox", { name: "Season" });
  expect(await screen.findByText("1 student hasn't started the assigned passage yet.")).toBeInTheDocument();
  expect(screen.queryByText(/2 students haven't started/)).not.toBeInTheDocument();
});
