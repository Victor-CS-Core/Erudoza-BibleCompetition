// Registration + update glue for the service worker in public/sw.js.
//
// The cache-family constants below mirror the worker script (a plain
// static file cannot import this module). The unit tests in
// serviceWorker.test.ts parse sw.js and fail if the two ever drift.
//
// Update contract (Combined Plan, Task 1): a new worker waits — the app
// surfaces a plain, non-blocking prompt via onUpdateReady, and only the
// user's tap posts SKIP_WAITING and reloads on controllerchange. Nothing
// here ever reloads the page on its own.

export const SHELL_CACHE_PREFIX = "erudoza-shell-";
export const SMART_SEARCH_CACHE_PREFIX = "erudoza-smart-search-";
export const SHELL_CACHE_NAME = "erudoza-shell-v3";
export const SMART_SEARCH_CACHE_NAME = "erudoza-smart-search-v1";

export type UpdateReadyHandler = (applyUpdate: () => void) => void;

function watchForWaitingWorker(
  registration: ServiceWorkerRegistration,
  onUpdateReady: UpdateReadyHandler,
) {
  let reported = false;
  const report = (worker: ServiceWorker) => {
    if (reported) return;
    reported = true;
    onUpdateReady(() => applyUpdate(worker));
  };

  // A worker may already be waiting when the page (re)opens.
  if (registration.waiting && navigator.serviceWorker.controller) {
    report(registration.waiting);
  }

  registration.addEventListener("updatefound", () => {
    const installing = registration.installing;
    if (!installing) return;
    installing.addEventListener("statechange", () => {
      // "installed" alongside an existing controller means this is an
      // update waiting for the user's go — not the first install.
      if (installing.state === "installed" && navigator.serviceWorker.controller) {
        report(installing);
      }
    });
  });
}

function applyUpdate(worker: ServiceWorker) {
  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
  worker.postMessage({ type: "SKIP_WAITING" });
}

export async function registerServiceWorker(
  options: { onUpdateReady?: UpdateReadyHandler } = {},
): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  try {
    const registration = await navigator.serviceWorker.register("/sw.js");
    if (options.onUpdateReady) {
      watchForWaitingWorker(registration, options.onUpdateReady);
    }
    return registration;
  } catch {
    // The app works fully without the worker; offline support just stays off.
    return null;
  }
}
