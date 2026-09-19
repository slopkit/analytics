export const SYSTEM_PAGES = [
  { stem: "events", route: "/events", fallback: "Events" },
  { stem: "metrics", route: "/metrics", fallback: "Metrics" },
  { stem: "infer", route: "/infer", fallback: "Infer" },
  { stem: "cache", route: "/cache", fallback: "Cache" },
] as const;

export type PageRef = { id: string; title: string };
export type ReportEntry = { route: string; id: string; title: string; file: string };

export type PageManifest = {
  hasRoot: boolean;
  pages: Record<string, PageRef>;
  reports: ReportEntry[];
};

export function reportRouteFromRel(rel: string): string {
  const stem = rel.replace(/\.mdx$/, "");
  if (stem === "index") return "/p";
  if (stem.endsWith("/index")) return `/p/${stem.slice(0, -"/index".length)}`;
  return `/p/${stem}`;
}

export function pageTitles(manifest: PageManifest): Record<string, string> {
  return Object.fromEntries(Object.entries(manifest.pages).map(([route, page]) => [route, page.title]));
}

export function pageLabel(route: string, title?: string): string {
  if (title) return title;
  if (route === "/") return "Home";
  if (route === "/p") return "Reports";
  const seg = route.split("/").filter(Boolean).pop();
  return seg ?? route;
}

export function resolvePageSrc(src: string): string {
  const trimmed = src.replace(/^\.\//, "").replace(/\.mdx$/, "");
  if (trimmed.startsWith("/")) return trimmed;
  return reportRouteFromRel(`${trimmed}.mdx`);
}

export function childRoutes(
  reports: ReportEntry[],
  dirRoute: string,
): { href: string; title: string }[] {
  const prefix = dirRoute === "/p" ? "/p/" : `${dirRoute}/`;
  const seen = new Map<string, string>();
  for (const r of reports) {
    if (!r.route.startsWith(prefix)) continue;
    const first = r.route.slice(prefix.length).split("/")[0]!;
    const href = `${prefix}${first}`;
    if (!seen.has(href)) {
      const exact = reports.find((x) => x.route === href);
      seen.set(href, exact?.title ?? first);
    }
  }
  return [...seen.entries()].map(([href, title]) => ({ href, title })).sort((a, b) => a.href.localeCompare(b.href));
}

export function ancestorDirs(filePath: string): string[] {
  const parts = filePath.split("/").filter(Boolean);
  const dirs: string[] = [];
  for (let i = 1; i < parts.length; i++) dirs.push(parts.slice(0, i).join("/"));
  return dirs;
}

export function treePathFromRoute(route: string): string | undefined {
  if (route === "/p" || !route.startsWith("/p/")) return;
  return route.slice("/p/".length);
}
