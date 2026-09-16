import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageRoutes } from "../src/page_routes";

describe("pageRoutes", () => {
  test("imports MDX pages as virtual modules Vite can bundle", async () => {
    const repo = mkdtempSync(join(tmpdir(), "panel-pages-"));
    mkdirSync(join(repo, "pages"));
    writeFileSync(join(repo, "pages", "events.mdx"), "## Events\n");
    writeFileSync(join(repo, "pages", "infer.mdx"), "<InferList />\n");
    const plugin = pageRoutes(repo);
    expect(plugin.resolveId("virtual:pages")).toBe("virtual:pages");
    expect(plugin.resolveId("virtual:page/events.mdx")).toBe("virtual:page/events.mdx.js");
    expect(plugin.resolveId("virtual:page/events.mdx.js")).toBe("virtual:page/events.mdx.js");
    const code = plugin.load("virtual:pages");
    expect(code).toContain('"/events": () => import("virtual:page/events.mdx.js")');
    expect(code).toContain('"/": () => import("virtual:page/infer.mdx.js")');
    expect(code).not.toContain("/@fs/");
    expect(code).not.toContain("/pages/");
    expect(code).not.toContain(repo);
    expect(plugin.load("virtual:page/events.mdx.js")).toBe("## Events\n");
    const compiled = await plugin.transform("## Events\n", "virtual:page/events.mdx.js");
    expect(compiled?.code).toMatch(/export default/);
    expect(compiled?.code).toMatch(/jsx-runtime/);
  });
});
