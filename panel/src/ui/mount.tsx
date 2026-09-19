import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applyTheme, themeFromStorage } from "../theme";
import { App } from "./App";
import { ErrorBoundary } from "./components/ErrorBoundary";
import type { PanelPages } from "./page_loaders";
import "./styles.css";

export function mount(el: Element | null, ctx: PanelPages) {
  if (!el) throw new Error("panel root missing");
  applyTheme(
    themeFromStorage(
      localStorage.getItem("panel-theme"),
      window.matchMedia("(prefers-color-scheme: dark)").matches,
    ),
  );
  createRoot(el).render(
    <StrictMode>
      <ErrorBoundary name="App">
        <App pages={ctx.pages} manifest={ctx.manifest} />
      </ErrorBoundary>
    </StrictMode>,
  );
}
