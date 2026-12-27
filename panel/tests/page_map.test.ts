import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageLabel, pageTitles, reportRouteFromRel, resolvePageSrc } from "../src/page_map.ts";
import { buildPageManifest, walkMdx } from "../src/page_scan.ts";

test("maps report files onto /p routes, never /index", () => {
  expect(reportRouteFromRel("index.mdx")).toBe("/p");
  expect(reportRouteFromRel("root.mdx")).toBe("/p/root");
  expect(reportRouteFromRel("kpis.mdx")).toBe("/p/kpis");
  expect(reportRouteFromRel("lalala/index.mdx")).toBe("/p/lalala");
  expect(reportRouteFromRel("lalala/report.mdx")).toBe("/p/lalala/report");
});

test("walks nested MDX files", () => {
  const dir = mkdtempSync(join(tmpdir(), "pages-walk-"));
  mkdirSync(join(dir, "lalala"));
  writeFileSync(join(dir, "kpis.mdx"), "# k\n");
  writeFileSync(join(dir, "lalala", "report.mdx"), "# r\n");
  expect(walkMdx(dir)).toEqual(["kpis.mdx", "lalala/report.mdx"]);
});

test("resolves Page src to a system path or /p report", () => {
  expect(resolvePageSrc("/events")).toBe("/events");
  expect(resolvePageSrc("kpis.mdx")).toBe("/p/kpis");
  expect(resolvePageSrc("./lalala/report")).toBe("/p/lalala/report");
});

test("pageTitles reads titles from the manifest", () => {
  expect(
    pageTitles({
      hasRoot: false,
      pages: { "/events": { id: "system/events.mdx", title: "Events" } },
      reports: [],
    }),
  ).toEqual({ "/events": "Events" });
});

test("labels use frontmatter title or the last path segment", () => {
  expect(pageLabel("/p/kpis", "KPIs")).toBe("KPIs");
  expect(pageLabel("/p/runtime", undefined)).toBe("runtime");
  expect(pageLabel("/p", undefined)).toBe("Reports");
  expect(pageLabel("/", undefined)).toBe("Home");
});

test("builds a manifest with system pages, reports, and optional root", () => {
  const repo = mkdtempSync(join(tmpdir(), "pages-manifest-"));
  mkdirSync(join(repo, "pages", "lalala"), { recursive: true });
  writeFileSync(join(repo, "pages", "root.mdx"), "---\ntitle: Home\n---\n# hi\n");
  writeFileSync(join(repo, "pages", "kpis.mdx"), "---\ntitle: KPIs\n---\n");
  writeFileSync(join(repo, "pages", "lalala", "report.mdx"), "# r\n");
  const system = mkdtempSync(join(tmpdir(), "system-pages-"));
  writeFileSync(join(system, "events.mdx"), "---\ntitle: Events log\n---\n");
  writeFileSync(join(system, "metrics.mdx"), "<Kpi />\n");
  writeFileSync(join(system, "infer.mdx"), "<InferList />\n");
  writeFileSync(join(system, "cache.mdx"), "<CacheList />\n");
  const manifest = buildPageManifest(repo, system);
  expect(manifest.hasRoot).toBe(true);
  expect(manifest.pages["/"]).toEqual({ id: "report/root.mdx", title: "Home" });
  expect(manifest.pages["/p/root"]).toEqual({ id: "report/root.mdx", title: "Home" });
  expect(manifest.pages["/p/kpis"]).toEqual({ id: "report/kpis.mdx", title: "KPIs" });
  expect(manifest.pages["/p/lalala/report"]).toEqual({
    id: "report/lalala/report.mdx",
    title: "report",
  });
  expect(manifest.pages["/events"]?.id).toBe("system/events.mdx");
  expect(manifest.pages["/events"]?.title).toBe("Events log");
  expect(manifest.pages["/metrics"]?.title).toBe("Metrics");
  expect(manifest.pages["/p"]).toBeUndefined();
  expect(manifest.reports.map((r) => r.route)).toEqual(["/p/kpis", "/p/lalala/report", "/p/root"]);
});
