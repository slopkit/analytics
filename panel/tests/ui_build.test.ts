import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPanelUi, distResponse, existingPanelDist } from "../src/ui_dist";

describe("production UI build", () => {
  test("emits hashed JS and serves SPA routes without Vite URLs", async () => {
    const repo = join(import.meta.dir, "../../template");
    const out = mkdtempSync(join(tmpdir(), "panel-dist-"));
    expect(existingPanelDist(out)).toBeUndefined();
    await buildPanelUi(repo, out);
    expect(existingPanelDist(out)).toBe(out);
    const html = readFileSync(join(out, "index.html"), "utf8");
    expect(html).not.toContain("@vite/client");
    expect(html).not.toContain("virtual:page");
    expect(html).not.toContain("/src/ui/main.tsx");
    expect(html).toMatch(/\/assets\/[^"]+\.js/);
    const js = readdirSync(join(out, "assets")).filter((f) => f.endsWith(".js"));
    expect(js.length).toBeGreaterThan(0);
    expect(js.every((f) => !f.includes(".mdx"))).toBe(true);
    expect(html).not.toContain("crossorigin");
    for (const route of ["/", "/events", "/metrics", "/infer", "/cache", "/p", "/p/kpis"]) {
      const res = distResponse(out, route);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.text()).toBe(html);
    }
    expect(distResponse(out, "/index").status).toBe(404);
    const asset = html.match(/\/assets\/[^"]+\.js/)?.[0];
    expect(asset).toBeTruthy();
    const jsRes = distResponse(out, asset!);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("content-type")).toContain("javascript");
    expect(jsRes.headers.get("access-control-allow-origin")).toBe("*");
    const body = await jsRes.text();
    expect(body).not.toContain("virtual:page/");
    expect(body).not.toContain("/@id/");
    const chunks = [...body.matchAll(/import\(`\.\/([^`]+)`\)/g)].map((m) => m[1]);
    expect(chunks.length).toBeGreaterThan(0);
    expect(chunks.every((c) => c.endsWith(".js") && !c.includes(".mdx"))).toBe(true);
    const pageBodies = await Promise.all(chunks.map((c) => distResponse(out, `/assets/${c}`).text()));
    const events = pageBodies.find((c) => c.includes("Events per day"));
    expect(events).toBeTruthy();
    new Bun.Transpiler({ loader: "js" }).transform(events!);
    expect(events).toContain("Chart");
  }, 60_000);

  test("ignores a dist built for another panel-repo revision", () => {
    const out = mkdtempSync(join(tmpdir(), "panel-stamp-"));
    writeFileSync(join(out, "index.html"), "<html></html>");
    writeFileSync(join(out, ".repo-rev"), "aaa\n");
    expect(existingPanelDist(out, "bbb")).toBeUndefined();
    expect(existingPanelDist(out, "aaa")).toBe(out);
    expect(existingPanelDist(out)).toBe(out);
  });
});
