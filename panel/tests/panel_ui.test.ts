import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadImportMap, resolvePanelUiRoot, servePanelUi, syncPanelUi } from "../src/panel_ui.ts";

describe("servePanelUi", () => {
  test("serves a hashed file from the vendor tree", async () => {
    const dir = mkdtempSync(join(tmpdir(), "panel-ui-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "assets", "shell-ggg.js"), "export function mount() {}");
    const res = servePanelUi(dir, "/panel-ui/assets/shell-ggg.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("javascript");
    expect(await res.text()).toContain("mount");
  });

  test("rejects path escape", () => {
    const dir = mkdtempSync(join(tmpdir(), "panel-ui-"));
    expect(servePanelUi(dir, "/panel-ui/../secret").status).toBe(404);
  });
});

describe("resolvePanelUiRoot", () => {
  test("uses the cached copy when an import map is present", () => {
    const cache = mkdtempSync(join(tmpdir(), "panel-ui-cache-"));
    const vendor = mkdtempSync(join(tmpdir(), "panel-ui-vendor-"));
    mkdirSync(join(cache, "panel-ui"));
    writeFileSync(
      join(cache, "panel-ui", "importmap.json"),
      JSON.stringify({ imports: { "panel-ui": "./assets/shell.js" }, css: [] }),
    );
    expect(resolvePanelUiRoot(cache, vendor)).toBe(join(cache, "panel-ui"));
    expect(resolvePanelUiRoot(mkdtempSync(join(tmpdir(), "panel-ui-empty-")), vendor)).toBe(vendor);
  });
});

describe("syncPanelUi", () => {
  test("downloads the import map and each listed file", async () => {
    const dest = mkdtempSync(join(tmpdir(), "panel-ui-sync-"));
    const files: Record<string, string> = {
      "/importmap.json": JSON.stringify({
        imports: { "panel-ui": "./assets/shell-ggg.js" },
        css: ["./assets/shell-ggg.css"],
      }),
      "/assets/shell-ggg.js": "export function mount() {}",
      "/assets/shell-ggg.css": "body{}",
    };
    const fetched: string[] = [];
    await syncPanelUi("https://cdn.example/latest", dest, async (url) => {
      fetched.push(url);
      const path = url.replace("https://cdn.example/latest", "");
      const body = files[path];
      if (!body) return new Response("missing", { status: 404 });
      return new Response(body, { status: 200 });
    });
    expect(fetched).toContain("https://cdn.example/latest/importmap.json");
    expect(fetched).toContain("https://cdn.example/latest/assets/shell-ggg.js");
    expect(loadImportMap(dest)?.imports["panel-ui"]).toBe("./assets/shell-ggg.js");
    expect(readFileSync(join(dest, "assets", "shell-ggg.js"), "utf8")).toContain("mount");
    expect(readFileSync(join(dest, "assets", "shell-ggg.css"), "utf8")).toBe("body{}");
  });
});
