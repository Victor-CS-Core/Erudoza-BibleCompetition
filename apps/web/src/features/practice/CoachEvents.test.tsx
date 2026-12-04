import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { practiceApi } from "../../api/practice";
import { CoachEvents } from "./CoachEvents";

vi.mock("../../api/practice", () => ({ practiceApi: { events: vi.fn(), eventRoster: vi.fn(), createEvent: vi.fn(), updateEvent: vi.fn(), openEvent: vi.fn(), cancelEvent: vi.fn(), duplicateEvent: vi.fn() }, pbeApi: { enabled: vi.fn() } }));
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ me: { userId: "coach", organizationId: "org" } }) }));

const members = [
  { userId: "u-ruth", displayName: "Ruth", kind: "Student" },
  { userId: "u-daniel", displayName: "Daniel", kind: "Student" },
];

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(practiceApi.events).mockResolvedValue({ events: [] });
  vi.mocked(practiceApi.eventRoster).mockResolvedValue({ members } as never);
});

function mount(path: string) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter initialEntries={[path]}><CoachEvents org="org" seasons={[{ id: "season-1", name: "Daniel" }]} /></MemoryRouter></QueryClientProvider>);
}

it("Coach Insights jump: the creation surface opens with the student named in a banner and pre-placed on Team 1", async () => {
  mount("/admin/practice?inviteStudentId=u-ruth&inviteStudentName=Ruth#create-event");
  expect(await screen.findByText(/Setting up a team quest for Ruth/)).toBeInTheDocument();
  const teamSelect = await screen.findByLabelText("Team for Ruth");
  expect(teamSelect).toHaveValue("1");
  expect(screen.getByLabelText("Team for Daniel")).toHaveValue("0");
});

it("without an invite, the creation surface opens unfilled and banner-free", async () => {
  mount("/admin/practice#create-event");
  expect(await screen.findByLabelText("Team for Ruth")).toHaveValue("0");
  expect(screen.queryByText(/Setting up a team quest/)).not.toBeInTheDocument();
});
