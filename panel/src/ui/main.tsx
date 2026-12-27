import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { manifest, pages } from "virtual:pages";
import { applyTheme, themeFromStorage } from "../theme.ts";
import { App } from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import "./styles.css";

applyTheme(
  themeFromStorage(
    localStorage.getItem("panel-theme"),
    window.matchMedia("(prefers-color-scheme: dark)").matches,
  ),
);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary name="App">
      <App pages={pages} manifest={manifest} />
    </ErrorBoundary>
  </StrictMode>,
);
