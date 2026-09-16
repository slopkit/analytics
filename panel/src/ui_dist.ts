import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const panelRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const MIME: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

export const panelDistDir = join(panelRoot, "dist");

export function existingPanelDist(outDir = panelDistDir): string | undefined {
  if (process.env.PANEL_REBUILD === "1") return;
  if (existsSync(join(outDir, "index.html"))) return outDir;
}

export async function buildPanelUi(repo: string, outDir = panelDistDir): Promise<string> {
  process.env.PANEL_REPO = repo;
  await build({
    configFile: join(panelRoot, "vite.config.ts"),
    root: panelRoot,
    mode: "production",
    build: { outDir, emptyOutDir: true },
  });
  return outDir;
}

const SPA = new Set(["/", "/infer", "/events", "/metrics"]);

export function distResponse(root: string, pathname: string): Response {
  const rel = SPA.has(pathname) ? "index.html" : pathname.replace(/^\/+/, "");
  if (!rel || rel.includes("\0")) return new Response("not found", { status: 404 });
  const rootAbs = resolve(root);
  const file = resolve(rootAbs, rel);
  if (file !== rootAbs && !file.startsWith(rootAbs + sep)) {
    return new Response("not found", { status: 404 });
  }
  if (!existsSync(file) || statSync(file).isDirectory()) {
    return new Response("not found", { status: 404 });
  }
  const ext = file.slice(file.lastIndexOf("."));
  const hashed = /\/assets\/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/.test(file);
  return new Response(readFileSync(file), {
    headers: {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "x-content-type-options": "nosniff",
      "access-control-allow-origin": "*",
      "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-store",
    },
  });
}
