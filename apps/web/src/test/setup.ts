import "@testing-library/jest-dom/vitest";

// jsdom does not implement <dialog> modal methods; shim them so dialog-based
// components (TrainingDialog and its callers) can be tested.
// jsdom logs "Not implemented" for window.scrollTo and canvas 2d contexts.
// Neither affects assertions — scroll restore is spied per-test where it
// matters, and canvas consumers already handle a null context — so shim
// both quietly to keep suite output actionable.
if (typeof window !== "undefined") {
  window.scrollTo = () => undefined;
}
if (typeof HTMLCanvasElement !== "undefined") {
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
}

if (typeof HTMLDialogElement !== "undefined") {
  if (typeof HTMLDialogElement.prototype.showModal !== "function") {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.open = true; };
  }
  if (typeof HTMLDialogElement.prototype.close !== "function") {
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.open = false; };
  }
}
