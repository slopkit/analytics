import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPanelUi, distResponse, panelDistDir } from "./ui_dist";

const panelRoot = dirname(fileURLToPath(import.meta.url));
const repo = process.env.PANEL_REPO_DIR ?? join(panelRoot, "../../template");
const dist = await buildPanelUi(repo, panelDistDir);

const server = Bun.serve({
  hostname: process.env.PANEL_HTTP_HOST ?? "127.0.0.1",
  port: Number(process.env.PANEL_HTTP_PORT ?? 7411),
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/health") return new Response("ok");
    if (url.pathname === "/api/infer") return Response.json({ events: [], metrics: [] });
    if (url.pathname === "/api/repo") {
      return Response.json({ local: null, remote: null, behind: false });
    }
    if (req.method === "POST" && (url.pathname === "/api/repo/pull" || url.pathname === "/internal/repo-pull")) {
      return Response.json({ local: null, remote: null, behind: false });
    }
    if (url.pathname === "/cache/index.json") return Response.json([]);
    if (req.method === "POST" && url.pathname.startsWith("/api/cache/refresh")) {
      return Response.json([]);
    }
    if (url.pathname.startsWith("/api/cache/")) return Response.json([]);
    return distResponse(dist, url.pathname);
  },
});

console.log(`panel preview ${dist} on http://${server.hostname}:${server.port}`);
