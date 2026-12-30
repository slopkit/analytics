import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { manifest, pages } from "virtual:pages";
import { applyTheme, readTheme } from "../theme.ts";
import { App } from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import "./styles.css";

applyTheme(readTheme());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary name="App">
      <App pages={pages} manifest={manifest} />
    </ErrorBoundary>
  </StrictMode>,
);
