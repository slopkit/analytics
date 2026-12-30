import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadImportMap, resolvePanelUiRoot, servePanelUi } from "./panel_ui.ts";
import {
  internalRequestAuthorized,
  isInternalPath,
  unauthorizedInternal,
} from "./internal_guard.ts";
import { isSpaPath } from "./spa_path.ts";
import { panelStubHtml } from "./stub_html.ts";
import { buildPanelPages, buildPanelShell, distResponse, panelDistDir, panelUiDir } from "./ui_dist.ts";

const panelRoot = dirname(fileURLToPath(import.meta.url));
const repo = process.env.PANEL_REPO_DIR ?? join(panelRoot, "../../template");
if (!loadImportMap(panelUiDir)) await buildPanelShell();
const dist = await buildPanelPages(repo, panelDistDir);
const uiRoot = resolvePanelUiRoot(process.env.PANEL_CACHE_DIR ?? join(repo, "data/cache"), panelUiDir);

const server = Bun.serve({
  hostname: process.env.PANEL_HTTP_HOST ?? "127.0.0.1",
  port: Number(process.env.PANEL_HTTP_PORT ?? 7411),
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/health") return new Response("ok");
    if (
      isInternalPath(url.pathname) &&
      !internalRequestAuthorized(req, process.env.PANEL_INTERNAL_TOKEN ?? "")
    ) {
      return unauthorizedInternal();
    }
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
    if (url.pathname.startsWith("/panel-ui/")) return servePanelUi(uiRoot, url.pathname);
    if (isSpaPath(url.pathname)) {
      const map = loadImportMap(uiRoot);
      if (!map) return new Response("panel-ui missing", { status: 503 });
      return distResponse(dist, url.pathname, panelStubHtml(map));
    }
    return distResponse(dist, url.pathname);
  },
});

console.log(`panel preview ${dist} on http://${server.hostname}:${server.port}`);
