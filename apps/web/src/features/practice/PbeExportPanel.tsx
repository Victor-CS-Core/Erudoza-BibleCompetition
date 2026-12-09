import { useState } from "react";
import { pbeApi } from "../../api/practice";
import { Button, useToast } from "../../components/ui";
import { ConfirmationDialog } from "../../components/ui/ConfirmationDialog";

/**
 * PDF export for projector/paper (Combined Plan Task 17). The selection
 * itself lives in the bank editor, keyed by question ID over published-head
 * rows, so it survives "Load more" pagination; this panel owns the count,
 * the dialog, and the download. The export is English only — the dialog
 * says so plainly.
 */
export function PbeExportPanel({ org, season, selectedIds, onClearSelection }: {
  org: string; season: string; selectedIds: string[]; onClearSelection: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const count = selectedIds.length;

  async function download() {
    setPending(true); setError(null);
    try {
      const blob = await pbeApi.exportPdf(org, season, selectedIds);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "erudoza-pbe-practice-set.pdf";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setOpen(false);
      toast.success(`Exported ${count} question${count === 1 ? "" : "s"} as a PDF.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The export could not be created. Please try again.");
    } finally { setPending(false); }
  }

  return <div className="pbe-export-panel">
    <p>{count} published question{count === 1 ? "" : "s"} selected for export{count > 0 && <> · <Button variant="ghost" onClick={onClearSelection}>Clear selection</Button></>}</p>
    <Button variant="secondary" disabled={count === 0} onClick={() => { setError(null); setOpen(true); }}>Export for projector/paper</Button>
    {open && <ConfirmationDialog
      title="Export for projector/paper"
      description={<>Downloads a PDF of the {count} selected published question{count === 1 ? "" : "s"}: question pages with citations and prompts, then the answer key on separate final pages. The export is in <strong>English</strong>.</>}
      confirmLabel="Download PDF"
      pendingLabel="Preparing PDF…"
      pending={pending}
      error={error}
      onCancel={() => { if (!pending) setOpen(false); }}
      onConfirm={() => void download()}
    />}
  </div>;
}
