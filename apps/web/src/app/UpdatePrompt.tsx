import { Button, Notice } from "../components/ui";

// Non-blocking service-worker update prompt (Combined Plan, Task 1).
// It never interrupts what the student is doing: it sits at the bottom of
// the screen until the user taps Reload or Later. Dismissing it loses
// nothing — the waiting worker stays waiting and the prompt returns on
// the next open.
export function UpdatePrompt({
  onReload,
  onDismiss,
}: {
  onReload: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      style={{
        position: "fixed",
        insetInline: "var(--er-space-4)",
        bottom: "var(--er-space-4)",
        zIndex: 1000,
        display: "flex",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <Notice
        tone="info"
        style={{
          pointerEvents: "auto",
          display: "flex",
          alignItems: "center",
          gap: "var(--er-space-3)",
          flexWrap: "wrap",
          boxShadow: "var(--er-shadow, 0 8px 30px rgba(16, 46, 71, 0.25))",
        }}
      >
        <span>Update ready — tap to reload</span>
        <Button size="compact" onClick={onReload}>
          Reload
        </Button>
        <Button size="compact" variant="ghost" onClick={onDismiss}>
          Later
        </Button>
      </Notice>
    </div>
  );
}
