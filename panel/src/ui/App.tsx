import { MDXProvider } from "@mdx-js/react";
import { useEffect, useState, type ComponentType } from "react";
import { breadcrumbs } from "../breadcrumbs.ts";
import { pageTitles, type PageManifest } from "../page_map.ts";
import { applyTheme, themeFromStorage, type Theme } from "../theme.ts";
import { Pages, usePages, type PageLoaders } from "./page_loaders.ts";
import { CacheList } from "./components/CacheList.tsx";
import { Chart } from "./components/Chart.tsx";
import { DataTable } from "./components/DataTable.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { InferList } from "./components/InferList.tsx";
import { Kpi } from "./components/Kpi.tsx";
import { Page } from "./components/Page.tsx";
import { ReportsTree } from "./components/ReportsTree.tsx";
import { CacheTile, DirectoryTiles, EventsTile, HubTiles, InferTile, MetricsTile, ReportsTile } from "./components/SystemTiles.tsx";
import { ThemeSwitch } from "./components/ThemeSwitch.tsx";
import { Tile } from "./components/Tile.tsx";
import { Navigate } from "./nav.ts";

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

function isReportPath(path: string) {
  return path === "/p" || path.startsWith("/p/");
}

function LoadedPage({ path }: { path: string }) {
  const { pages, manifest } = usePages();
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
      if (isReportPath(path)) {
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
  }, [manifest.hasRoot, pages, path]);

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

function readTheme(): Theme {
  return themeFromStorage(
    localStorage.getItem("panel-theme"),
    window.matchMedia("(prefers-color-scheme: dark)").matches,
  );
}

export function App({ pages, manifest }: { pages: PageLoaders; manifest: PageManifest }) {
  const [path, setPath] = useState(pathOf);
  const [locate, setLocate] = useState(0);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const report = isReportPath(path);
  const crumbs = breadcrumbs(path, pageTitles(manifest));

  useEffect(() => {
    applyTheme(theme);
    localStorage.setItem("panel-theme", theme);
  }, [theme]);

  useEffect(() => {
    const onPop = () => setPath(pathOf());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const go = (href: string) => {
    if (href === pathOf()) {
      if (isReportPath(href)) setLocate((n) => n + 1);
      return;
    }
    history.pushState({}, "", href);
    setPath(pathOf());
  };

  return (
    <Pages.Provider value={{ pages, manifest }}>
      <Navigate.Provider value={go}>
      <header>
        <nav className="crumbs" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={`${c.href}:${i}`}>
              {i > 0 ? <span className="crumb-sep"> / </span> : null}
              <a
                href={c.href}
                className={i === 0 ? "brand" : undefined}
                aria-current={i === crumbs.length - 1 ? "page" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  go(c.href);
                }}
              >
                {c.label}
              </a>
            </span>
          ))}
        </nav>
        <ThemeSwitch theme={theme} onChange={setTheme} />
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
    </Pages.Provider>
  );
}
