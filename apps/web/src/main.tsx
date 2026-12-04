import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";
import { AppProviders } from "./app/providers";
import { registerServiceWorker } from "./app/serviceWorker";
import { UpdatePrompt } from "./app/UpdatePrompt";
import "./styles/index.css";

function renderApp() {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AppProviders>
        <App />
      </AppProviders>
    </StrictMode>,
  );
}

// The app module precedes the deferred provider in document order. Keep the
// parsing guard for alternate entry hosts; never wait for DOMContentLoaded.
if (document.readyState === "loading") {
  document.addEventListener("readystatechange", renderApp, { once: true });
} else {
  renderApp();
}

// Service worker (public/sw.js): offline app shell + the smart-search model
// cache family. A new worker version waits — the prompt below is plain and
// non-blocking, and only the user's tap applies the update (see
// app/serviceWorker.ts). Dismissing loses nothing: the prompt returns on
// the next open while the update is still waiting.
const updatePromptHost = document.createElement("div");
document.body.appendChild(updatePromptHost);
const updatePromptRoot = createRoot(updatePromptHost);
void registerServiceWorker({
  onUpdateReady: (applyUpdate) => {
    updatePromptRoot.render(
      <UpdatePrompt
        onReload={applyUpdate}
        onDismiss={() => updatePromptRoot.render(null)}
      />,
    );
  },
});
