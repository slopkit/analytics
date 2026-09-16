import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPanelUi, distResponse } from "../src/ui_dist";

describe("production UI build", () => {
  test("emits hashed JS and serves SPA routes without Vite URLs", async () => {
    const repo = join(import.meta.dir, "../../template");
    const out = mkdtempSync(join(tmpdir(), "panel-dist-"));
    await buildPanelUi(repo, out);
    const html = readFileSync(join(out, "index.html"), "utf8");
    expect(html).not.toContain("@vite/client");
    expect(html).not.toContain("virtual:page");
    expect(html).not.toContain("/src/ui/main.tsx");
    expect(html).toMatch(/\/assets\/[^"]+\.js/);
    const js = readdirSync(join(out, "assets")).filter((f) => f.endsWith(".js"));
    expect(js.length).toBeGreaterThan(0);
    for (const route of ["/", "/events", "/metrics", "/infer"]) {
      const res = distResponse(out, route);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(await res.text()).toBe(html);
    }
    const asset = html.match(/\/assets\/[^"]+\.js/)?.[0];
    expect(asset).toBeTruthy();
    const jsRes = distResponse(out, asset!);
    expect(jsRes.status).toBe(200);
    expect(jsRes.headers.get("content-type")).toContain("javascript");
    const body = await jsRes.text();
    expect(body).not.toContain("virtual:page/");
    expect(body).not.toContain("/@id/");
    const chunks = [...body.matchAll(/import\(`\.\/([^`]+)`\)/g)].map((m) => m[1]);
    expect(chunks.some((c) => c.startsWith("events.mdx-"))).toBe(true);
    expect(chunks.some((c) => c.startsWith("infer.mdx-"))).toBe(true);
    expect(chunks.some((c) => c.startsWith("metrics.mdx-"))).toBe(true);
    const events = await distResponse(out, `/assets/${chunks.find((c) => c.startsWith("events.mdx-"))}`).text();
    new Bun.Transpiler({ loader: "js" }).transform(events);
    expect(events).toContain("Chart");
    expect(events).toContain("Events per day");
  }, 60_000);
});
