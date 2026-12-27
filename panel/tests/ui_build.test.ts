import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadImportMap } from "../src/panel_ui.ts";
import { panelStubHtml } from "../src/stub_html.ts";
import { buildPanelPages, buildPanelShell, distResponse, existingPanelDist } from "../src/ui_dist.ts";

describe("production pages build", () => {
  test("emits /pages.js and compiled MDX chunks without the shell", async () => {
    const repo = join(import.meta.dir, "../../template");
    const out = mkdtempSync(join(tmpdir(), "panel-dist-"));
    expect(existingPanelDist(out)).toBeUndefined();
    await buildPanelPages(repo, out);
    expect(existingPanelDist(out)).toBe(out);
    const pagesJs = readFileSync(join(out, "pages.js"), "utf8");
    expect(pagesJs).toContain("/events");
    expect(pagesJs).not.toContain("virtual:page/");
    expect(pagesJs).not.toContain("/@id/");
    const js = readdirSync(join(out, "assets")).filter((f) => f.endsWith(".js"));
    expect(js.length).toBeGreaterThan(0);
    expect(js.every((f) => !f.includes(".mdx"))).toBe(true);
    const pageBodies = js.map((f) => readFileSync(join(out, "assets", f), "utf8"));
    const events = pageBodies.find((c) => c.includes("Events per day"));
    expect(events).toBeTruthy();
    new Bun.Transpiler({ loader: "js" }).transform(events!);
    expect(events).toContain("Chart");
    expect(pageBodies.join("\n")).not.toContain("echarts");
    const html = panelStubHtml({
      imports: { "panel-ui": "./assets/shell.js" },
      css: [],
    });
    for (const route of ["/", "/events", "/metrics", "/infer", "/cache", "/p", "/p/kpis"]) {
      const res = distResponse(out, route, html);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe(html);
    }
    expect(distResponse(out, "/index", html).status).toBe(404);
    const pagesRes = distResponse(out, "/pages.js", html);
    expect(pagesRes.status).toBe(200);
    expect(pagesRes.headers.get("content-type")).toContain("javascript");
  }, 60_000);

  test("ignores a dist built for another panel-repo revision", () => {
    const out = mkdtempSync(join(tmpdir(), "panel-stamp-"));
    writeFileSync(join(out, "pages.js"), "export const pages = {};\n");
    writeFileSync(join(out, ".repo-rev"), "aaa\n");
    expect(existingPanelDist(out, "bbb")).toBeUndefined();
    expect(existingPanelDist(out, "aaa")).toBe(out);
    expect(existingPanelDist(out)).toBe(out);
  });
});

describe("production shell build", () => {
  test("emits an import map for react, mdx, and panel-ui", async () => {
    const out = mkdtempSync(join(tmpdir(), "panel-shell-"));
    await buildPanelShell(out);
    const map = loadImportMap(out);
    expect(map).toBeTruthy();
    for (const spec of [
      "react",
      "react/jsx-runtime",
      "react-dom",
      "react-dom/client",
      "@mdx-js/react",
      "panel-ui",
    ]) {
      expect(map!.imports[spec]).toMatch(/^\.\/assets\/.+\.js$/);
    }
    const shell = readFileSync(join(out, map!.imports["panel-ui"]!.slice(2)), "utf8");
    expect(shell).toContain("mount");
    expect(map!.css.length).toBeGreaterThan(0);
    const jsx = await import(join(out, map!.imports["react/jsx-runtime"]!.slice(2)));
    expect(jsx.Fragment).toBeTruthy();
    expect(typeof jsx.jsx).toBe("function");
    const react = await import(join(out, map!.imports.react!.slice(2)));
    expect(typeof react.useState).toBe("function");
  }, 60_000);
});
