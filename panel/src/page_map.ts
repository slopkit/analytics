import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "./frontmatter.ts";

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

export function walkMdx(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const visit = (abs: string, prefix: string) => {
    for (const ent of readdirSync(abs, { withFileTypes: true })) {
      if (ent.name.startsWith(".")) continue;
      const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
      if (ent.isDirectory()) visit(join(abs, ent.name), rel);
      else if (ent.name.endsWith(".mdx")) out.push(rel);
    }
  };
  visit(dir, "");
  return out.sort();
}

export function reportRouteFromRel(rel: string): string {
  const stem = rel.replace(/\.mdx$/, "");
  if (stem === "index") return "/p";
  if (stem.endsWith("/index")) return `/p/${stem.slice(0, -"/index".length)}`;
  return `/p/${stem}`;
}

export function pageLabel(route: string, title?: string): string {
  if (title) return title;
  if (route === "/") return "Home";
  if (route === "/p") return "Reports";
  const seg = route.split("/").filter(Boolean).pop();
  return seg ?? route;
}

export function buildPageManifest(repo: string, systemDir: string): PageManifest {
  const pages: Record<string, PageRef> = {};
  const reports: ReportEntry[] = [];
  for (const sys of SYSTEM_PAGES) {
    const file = `${sys.stem}.mdx`;
    const source = existsSync(join(systemDir, file)) ? readFileSync(join(systemDir, file), "utf8") : "";
    const title = parseFrontmatter(source).title ?? sys.fallback;
    pages[sys.route] = { id: `system/${file}`, title };
  }
  const repoPages = join(repo, "pages");
  let hasRoot = false;
  for (const file of walkMdx(repoPages)) {
    const source = readFileSync(join(repoPages, file), "utf8");
    const title = parseFrontmatter(source).title ?? pageLabel(reportRouteFromRel(file), undefined);
    const id = `report/${file}`;
    const route = reportRouteFromRel(file);
    const ref = { id, title };
    pages[route] = ref;
    if (file === "root.mdx") {
      hasRoot = true;
      pages["/"] = ref;
    }
    reports.push({ route, id, title, file });
  }
  reports.sort((a, b) => a.route.localeCompare(b.route));
  return { hasRoot, pages, reports };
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
