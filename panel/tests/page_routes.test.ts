import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pageRoutes } from "../src/page_routes";

describe("pageRoutes", () => {
  test("imports MDX pages as virtual modules, not @fs paths", () => {
    const repo = mkdtempSync(join(tmpdir(), "panel-pages-"));
    mkdirSync(join(repo, "pages"));
    writeFileSync(join(repo, "pages", "events.mdx"), "## Events\n");
    writeFileSync(join(repo, "pages", "infer.mdx"), "<InferList />\n");
    const plugin = pageRoutes(repo);
    expect(plugin.resolveId("virtual:pages")).toBe("virtual:pages");
    expect(plugin.resolveId("virtual:page/events.mdx")).toBe("virtual:page/events.mdx");
    const code = plugin.load("virtual:pages");
    expect(code).toContain('"/events": () => import("virtual:page/events.mdx")');
    expect(code).toContain('"/": () => import("virtual:page/infer.mdx")');
    expect(code).not.toContain("/@fs/");
    expect(code).not.toContain(repo);
    expect(plugin.load("virtual:page/events.mdx")).toBe("## Events\n");
  });
});
