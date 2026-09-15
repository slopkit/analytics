import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
      expect(pages?.code).toContain('import("/@id/virtual:page/events.mdx")');
      expect(pages?.code).not.toContain("/@fs/");
      const mdx = await vite.transformRequest("virtual:page/events.mdx");
      expect(mdx?.code).toMatch(/export default/);
      expect(mdx?.code).not.toContain("/@fs/");
    } finally {
      await vite.close();
    }
  }, 20_000);
});
