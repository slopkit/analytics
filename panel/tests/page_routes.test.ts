import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageRoutes } from "../src/page_routes.ts";

describe("pageRoutes", () => {
  test("imports MDX pages as virtual modules Vite can bundle", async () => {
    const repo = mkdtempSync(join(tmpdir(), "panel-pages-"));
    mkdirSync(join(repo, "pages", "nested"), { recursive: true });
    writeFileSync(join(repo, "pages", "kpis.mdx"), "## KPIs\n");
    writeFileSync(join(repo, "pages", "nested", "report.mdx"), "# Nested\n");
    const system = mkdtempSync(join(tmpdir(), "panel-system-"));
    writeFileSync(join(system, "events.mdx"), "## Events\n");
    writeFileSync(join(system, "metrics.mdx"), "<Kpi />\n");
    writeFileSync(join(system, "infer.mdx"), "<InferList />\n");
    writeFileSync(join(system, "cache.mdx"), "<CacheList />\n");
    const plugin = pageRoutes(repo, system);
    expect(plugin.resolveId("virtual:pages")).toBe("virtual:pages");
    expect(plugin.resolveId("virtual:page/report/kpis.mdx")).toBe("virtual:page/report/kpis.mdx.js");
    expect(plugin.resolveId("virtual:page/system/events.mdx.js")).toBe("virtual:page/system/events.mdx.js");
    const code = plugin.load("virtual:pages");
    expect(code).toContain('"/p/kpis": () => import("virtual:page/report/kpis.mdx.js")');
    expect(code).toContain('"/p/nested/report": () => import("virtual:page/report/nested/report.mdx.js")');
    expect(code).toContain('"/events": () => import("virtual:page/system/events.mdx.js")');
    expect(code).not.toContain('"/": () => import("virtual:page/system/infer.mdx.js")');
    expect(code).not.toContain("/@fs/");
    expect(code).not.toContain("/pages/");
    expect(code).not.toContain(repo);
    expect(plugin.load("virtual:page/system/events.mdx.js")).toBe("## Events\n");
    const compiled = await plugin.transform("## Events\n", "virtual:page/system/events.mdx.js");
    expect(compiled?.code).toMatch(/export default/);
    expect(compiled?.code).toMatch(/jsx-runtime/);
  });

  test("resolves component imports from a report page inside the repo only", () => {
    const repo = mkdtempSync(join(tmpdir(), "panel-pages-"));
    mkdirSync(join(repo, "pages", "nested"), { recursive: true });
    const system = mkdtempSync(join(tmpdir(), "panel-system-"));
    const plugin = pageRoutes(repo, system);
    const seen: string[] = [];
    const ctx = {
      resolve: (id: string, _importer: undefined, opts: { skipSelf: boolean }) => {
        seen.push(`${id}|${opts.skipSelf}`);
        return Promise.resolve({ id });
      },
    };
    const top = plugin.resolveId.call(ctx, "../components/Visits", "virtual:page/report/visits.mdx.js");
    expect(top).toBeInstanceOf(Promise);
    const nested = plugin.resolveId.call(ctx, "../../components/X", "virtual:page/report/nested/a.mdx.js");
    expect(nested).toBeInstanceOf(Promise);
    expect(seen).toEqual([`${join(repo, "components", "Visits")}|true`, `${join(repo, "components", "X")}|true`]);
    // Outside the repo, and from system pages, nothing is resolved.
    expect(plugin.resolveId.call(ctx, "../../../etc/passwd", "virtual:page/report/visits.mdx.js")).toBeUndefined();
    expect(plugin.resolveId.call(ctx, "../components/Visits", "virtual:page/system/events.mdx.js")).toBeUndefined();
    expect(seen).toHaveLength(2);
  });
});
