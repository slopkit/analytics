import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PanelConfig } from "../src/config.ts";
import { openPanelDb } from "../src/db.ts";
import { startPanelHttp, type PanelState } from "../src/http.ts";

test("GET / serves the stub and /panel-ui from the cached shell", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-http-ui-"));
  const dist = join(dir, "dist");
  mkdirSync(dist);
  writeFileSync(
    join(dist, "pages.js"),
    "export const pages = {};\nexport const manifest = { hasRoot: false, pages: {}, reports: [] };\n",
  );
  const cache = join(dir, "cache");
  mkdirSync(join(cache, "panel-ui", "assets"), { recursive: true });
  writeFileSync(
    join(cache, "panel-ui", "importmap.json"),
    JSON.stringify({
      imports: { "panel-ui": "./assets/shell.js", react: "./assets/react.js" },
      css: ["./assets/shell.css"],
    }),
  );
  writeFileSync(join(cache, "panel-ui", "assets", "shell.js"), "export function mount() {}");
  writeFileSync(join(cache, "panel-ui", "assets", "shell.css"), "body{}");
  const panel = await openPanelDb(join(dir, "p.duckdb"));
  const cfg = {
    instance: "local",
    quackUri: "quack:localhost",
    quackToken: "panel-token",
    collectorUrl: "http://127.0.0.1:7410",
    collectorDuckdbPath: "",
    panelDuckdbPath: join(dir, "p.duckdb"),
    cacheDir: cache,
    repoRoot: dir,
    repoUrl: "",
    repoBranch: "main",
    maxBytes: 33_554_432,
    maxRows: 500_000,
    httpHost: "127.0.0.1",
    httpPort: 0,
    internalToken: "test-secret",
  } satisfies PanelConfig;
  const state: PanelState = { cfg, db: panel, panelCatalog: "p", entries: [] };
  const http = startPanelHttp(
    { httpHost: "127.0.0.1", httpPort: 0, internalToken: cfg.internalToken },
    Promise.resolve({ state, ui: { dist } }),
  );
  try {
    await new Promise((r) => setTimeout(r, 20));
    const page = await fetch(`${http.url}/events`);
    expect(page.status).toBe(200);
    const html = await page.text();
    expect(html).toContain('import { mount } from "panel-ui"');
    expect(html).toContain("/panel-ui/assets/shell.js");
    expect(html).toContain("/pages.js");
    const shell = await fetch(`${http.url}/panel-ui/assets/shell.js`);
    expect(shell.status).toBe(200);
    expect(await shell.text()).toContain("mount");
    const pages = await fetch(`${http.url}/pages.js`);
    expect(pages.status).toBe(200);
    expect(await pages.text()).toContain("export const pages");
  } finally {
    http.stop();
    await panel.close();
    await rm(dir, { recursive: true, force: true });
  }
});
