import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageRoutes } from "../src/page_routes";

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
});
