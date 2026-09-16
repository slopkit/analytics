import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hoistImports } from "../src/hoist_imports";
import { startVite } from "../src/vite";

describe("vite virtual pages", () => {
  test("transformRequest compiles virtual:page MDX to a JS module", async () => {
    const repo = mkdtempSync(join(tmpdir(), "panel-vite-"));
    mkdirSync(join(repo, "pages"));
    writeFileSync(join(repo, "pages", "events.mdx"), "## Events\n");
    process.env.PANEL_REPO = repo;
    const vite = await startVite();
    try {
      const pages = await vite.transformRequest("virtual:pages");
      expect(pages?.code).toContain('import("/@id/virtual:page/events.mdx.js")');
      expect(pages?.code).not.toContain("/@fs/");
      expect(pages?.code).not.toMatch(/virtual:page\/events\.mdx"/);
      const mdx = hoistImports((await vite.transformRequest("virtual:page/events.mdx.js"))?.code ?? "");
      expect(mdx).toMatch(/export default/);
      expect(mdx).not.toContain("/@fs/");
      expect(mdx).not.toContain("jsxDEV");
      expect(mdx).toMatch(/^import /);
      expect(mdx).toMatch(/jsx-runtime/);
    } finally {
      await vite.close();
    }
  }, 20_000);
});
