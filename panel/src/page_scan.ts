import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatter } from "./frontmatter.ts";
import {
  pageLabel,
  reportRouteFromRel,
  SYSTEM_PAGES,
  type PageManifest,
  type PageRef,
  type ReportEntry,
} from "./page_map.ts";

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
