import { fireEvent, render, screen } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PbeExportPanel } from "./PbeExportPanel";
import { ToastProvider } from "../../components/ui";
import { pbeApi } from "../../api/practice";

vi.mock("../../api/practice", () => ({ pbeApi: { exportPdf: vi.fn() } }));
const exportMock = vi.mocked(pbeApi.exportPdf);

beforeAll(() => {
  // jsdom does not implement the native dialog methods (house pattern,
  // see TrainingDialog.test.tsx).
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
  URL.createObjectURL = vi.fn(() => "blob:export");
  URL.revokeObjectURL = vi.fn();
});

const countLine = (text: RegExp) => (_: string, el: Element | null) => el?.tagName === "P" && text.test(el.textContent ?? "");

function renderPanel(selectedIds: string[]) {
  return render(<ToastProvider><PbeExportPanel org="org" season="season" selectedIds={selectedIds} onClearSelection={vi.fn()} /></ToastProvider>);
}

describe("PbeExportPanel", () => {
  beforeEach(() => { exportMock.mockReset(); });

  it("disables the export button when nothing is selected", () => {
    renderPanel([]);
    expect(screen.getByText(countLine(/0 published questions selected for export/))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export for projector/paper" })).toBeDisabled();
  });

  it("states English plainly in the dialog and downloads the PDF on confirm", async () => {
    exportMock.mockResolvedValue(new Blob(["%PDF-fake"], { type: "application/pdf" }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    renderPanel(["q1", "q2"]);
    expect(screen.getByText(countLine(/2 published questions selected for export/))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Export for projector/paper" }));
    expect(await screen.findByText(/The export is in/)).toBeInTheDocument();
    expect(screen.getByText("English")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(await screen.findByText("Exported 2 questions as a PDF.")).toBeInTheDocument();
    expect(exportMock).toHaveBeenCalledWith("org", "season", ["q1", "q2"]);
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });

  it("keeps the dialog open and shows the endpoint error when the export fails", async () => {
    exportMock.mockRejectedValue(new Error("Question was not found in this season."));
    renderPanel(["q1"]);
    fireEvent.click(screen.getByRole("button", { name: "Export for projector/paper" }));
    await screen.findByText(/The export is in/);
    fireEvent.click(screen.getByRole("button", { name: "Download PDF" }));
    expect(await screen.findByText("Question was not found in this season.")).toBeInTheDocument();
  });
});
