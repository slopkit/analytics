import { MDXProvider } from "@mdx-js/react";
import { useEffect, useState, type ComponentType } from "react";
import { pages } from "virtual:pages";
import { Chart } from "./components/Chart";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Kpi } from "./components/Kpi";
import { DataTable } from "./components/DataTable";
import { CacheList } from "./components/CacheList";
import { InferList } from "./components/InferList";

const mdxComponents = { Chart, Kpi, DataTable, InferList, CacheList };

function pathOf() {
  const p = window.location.pathname;
  if (p === "/infer") return "/";
  return p === "" ? "/" : p;
}

export function App() {
  const [path, setPath] = useState(pathOf);
  const [Page, setPage] = useState<ComponentType | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onPop = () => setPath(pathOf());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    const load = pages[path] ?? pages["/"];
    if (!load) {
      setError("no page");
      return;
    }
    setError(null);
    void load()
      .then((mod) => setPage(() => mod.default))
      .catch((err: Error) => {
        const cause = err.cause instanceof Error ? err.cause.message : "";
        setError([err.message, cause].filter(Boolean).join(" — "));
      });
  }, [path]);

  const go = (href: string) => (e: React.MouseEvent) => {
    e.preventDefault();
    history.pushState({}, "", href);
    setPath(pathOf());
  };

  return (
    <>
      <header>
        <h1>
          {path === "/metrics"
            ? "Metrics"
            : path === "/events"
              ? "Events log"
              : path === "/cache"
                ? "Cache"
                : "Infer explorer"}
        </h1>
        <p>
          {path === "/metrics"
            ? "Quantiles and recent points for caller-named metrics."
            : path === "/events"
              ? "Daily volume, counts by name, and the recent event log."
              : path === "/cache"
                ? "Named query results. Refresh recopies the tables that query reads, then rematerializes it."
                : "Volume and field status for each name. Promote writes a catalog STRUCT."}
        </p>
      </header>
      <nav>
        <a href="/" aria-current={path === "/" ? "page" : undefined} onClick={go("/")}>
          Infer
        </a>
        <a href="/events" aria-current={path === "/events" ? "page" : undefined} onClick={go("/events")}>
          Events log
        </a>
        <a href="/metrics" aria-current={path === "/metrics" ? "page" : undefined} onClick={go("/metrics")}>
          Metrics
        </a>
        <a href="/cache" aria-current={path === "/cache" ? "page" : undefined} onClick={go("/cache")}>
          Cache
        </a>
      </nav>
      <main>
        {error ? <p className="err">{error}</p> : null}
        {Page ? (
          <ErrorBoundary name="Page" key={path}>
            <MDXProvider components={mdxComponents}>
              <Page />
            </MDXProvider>
          </ErrorBoundary>
        ) : (
          !error && <p className="mute">Loading…</p>
        )}
      </main>
    </>
  );
}
