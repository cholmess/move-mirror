import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { I18nextProvider } from "react-i18next";
import App from "./App";
import "./styles/global.css";
import { i18n } from "./i18n/i18nInstance";
import { uploadManualGame } from "./api/gamesClient";
import { startPendingGamesSync } from "./storage/boardNotebook";

// Over-the-board games saved without signal upload as soon as the device is back online.
startPendingGamesSync(uploadManualGame);

// The app shell works offline so the board notebook opens at venues with no coverage (production builds only).
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <App />
    </I18nextProvider>
  </StrictMode>
);
