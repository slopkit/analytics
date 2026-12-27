import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hoistImports } from "../src/hoist_imports.ts";
import { startVite } from "../src/vite.ts";

describe("vite virtual pages", () => {
  test("transformRequest compiles virtual:page MDX to a JS module", async () => {
    const repo = mkdtempSync(join(tmpdir(), "panel-vite-"));
    mkdirSync(join(repo, "pages"));
    writeFileSync(join(repo, "pages", "kpis.mdx"), "## KPIs\n");
    process.env.PANEL_REPO_DIR = repo;
    const vite = await startVite();
    try {
      const pages = await vite.transformRequest("virtual:pages");
      expect(pages?.code).toContain("virtual:page/report/kpis.mdx.js");
      expect(pages?.code).toContain("virtual:page/system/events.mdx.js");
      expect(pages?.code).toContain('"/p/kpis"');
      expect(pages?.code).toContain('"/events"');
      expect(pages?.code).not.toContain("/@fs/");
      const mdx = hoistImports((await vite.transformRequest("virtual:page/report/kpis.mdx.js"))?.code ?? "");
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
