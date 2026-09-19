import { MDXProvider } from "@mdx-js/react";
import { useEffect, useState, type ComponentType } from "react";
import { manifest, pages } from "virtual:pages";
import { breadcrumbs } from "../breadcrumbs";
import { CacheList } from "./components/CacheList";
import { Chart } from "./components/Chart";
import { DataTable } from "./components/DataTable";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { InferList } from "./components/InferList";
import { Kpi } from "./components/Kpi";
import { Page } from "./components/Page";
import { ReportsTree } from "./components/ReportsTree";
import { CacheTile, DirectoryTiles, EventsTile, HubTiles, InferTile, MetricsTile, ReportsTile } from "./components/SystemTiles";
import { Tile } from "./components/Tile";
import { Navigate } from "./nav";

const mdxComponents = {
  Chart,
  Kpi,
  DataTable,
  InferList,
  CacheList,
  Tile,
  Page,
  EventsTile,
  MetricsTile,
  InferTile,
  CacheTile,
  ReportsTile,
};

function pathOf() {
  const p = window.location.pathname;
  return p === "" ? "/" : p;
}

function titlesFromManifest() {
  return Object.fromEntries(Object.entries(manifest.pages).map(([route, page]) => [route, page.title]));
}

function LoadedPage({ path }: { path: string }) {
  const [PageView, setPageView] = useState<ComponentType | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = pages[path];
    if (!load) {
      if (path === "/" && !manifest.hasRoot) {
        setPageView(() => HubTiles);
        setError(null);
        return;
      }
      if (path === "/p" || path.startsWith("/p/")) {
        setPageView(() => () => <DirectoryTiles route={path} />);
        setError(null);
        return;
      }
      setError("no page");
      setPageView(null);
      return;
    }
    setError(null);
    void load()
      .then((mod) => setPageView(() => mod.default))
      .catch((err: Error) => {
        const cause = err.cause instanceof Error ? err.cause.message : "";
        setError([err.message, cause].filter(Boolean).join(" — "));
      });
  }, [path]);

  if (error) return <p className="err">{error}</p>;
  if (!PageView) return <p className="mute">Loading…</p>;
  return (
    <ErrorBoundary name="Page" key={path}>
      <MDXProvider components={mdxComponents}>
        <PageView />
      </MDXProvider>
    </ErrorBoundary>
  );
}

export function App() {
  const [path, setPath] = useState(pathOf);
  const [locate, setLocate] = useState(0);
  const report = path === "/p" || path.startsWith("/p/");
  const crumbs = breadcrumbs(path, titlesFromManifest());

  useEffect(() => {
    const onPop = () => setPath(pathOf());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const go = (href: string) => {
    history.pushState({}, "", href);
    setPath(pathOf());
  };

  return (
    <Navigate.Provider value={go}>
      <header>
        <p className="brand">
          <a href="/" onClick={(e) => { e.preventDefault(); go("/"); }}>
            Home
          </a>
        </p>
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={c.href}>
              {i > 0 ? <span className="crumb-sep"> / </span> : null}
              {i === crumbs.length - 1 ? (
                <span aria-current="page">{c.label}</span>
              ) : (
                <a
                  href={c.href}
                  onClick={(e) => {
                    e.preventDefault();
                    go(c.href);
                  }}
                >
                  {c.label}
                </a>
              )}
            </span>
          ))}
        </nav>
        {report ? (
          <button type="button" className="btn-quiet locate" onClick={() => setLocate((n) => n + 1)}>
            Locate
          </button>
        ) : null}
      </header>
      {report ? (
        <div className="split">
          <aside>
            <ReportsTree path={path} locate={locate} />
          </aside>
          <main>
            <LoadedPage path={path} />
          </main>
        </div>
      ) : (
        <main>
          <LoadedPage path={path} />
        </main>
      )}
    </Navigate.Provider>
  );
}
