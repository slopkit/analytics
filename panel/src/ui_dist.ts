import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { repoHead } from "./git.ts";
import { isSpaPath } from "./spa_path.ts";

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
export const panelUiDir = join(panelRoot, "dist-ui");
const repoStamp = ".repo-rev";

export function existingPanelDist(outDir = panelDistDir, repoRev?: string): string | undefined {
  if (process.env.PANEL_REBUILD === "1") return;
  if (!existsSync(join(outDir, "pages.js"))) return;
  if (repoRev) {
    if (!existsSync(join(outDir, repoStamp))) return;
    if (readFileSync(join(outDir, repoStamp), "utf8").trim() !== repoRev) return;
  }
  return outDir;
}

export async function buildPanelPages(repo: string, outDir = panelDistDir): Promise<string> {
  process.env.PANEL_REPO_DIR = repo;
  await build({
    configFile: join(panelRoot, "vite.pages.config.ts"),
    root: panelRoot,
    mode: "production",
    build: { outDir, emptyOutDir: true },
  });
  const rev = repoHead(repo);
  if (rev) writeFileSync(join(outDir, repoStamp), `${rev}\n`);
  return outDir;
}

export async function buildPanelUi(repo: string, outDir = panelDistDir): Promise<string> {
  return buildPanelPages(repo, outDir);
}

export async function buildPanelShell(outDir = panelUiDir): Promise<string> {
  await build({
    configFile: join(panelRoot, "vite.ui.config.ts"),
    root: panelRoot,
    mode: "production",
    build: { outDir, emptyOutDir: true },
  });
  return outDir;
}

export function distResponse(root: string, pathname: string, html?: string): Response {
  if (isSpaPath(pathname)) {
    if (!html) return new Response("not found", { status: 404 });
    return new Response(html, {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "x-content-type-options": "nosniff",
        "cache-control": "no-store",
      },
    });
  }
  const rel = pathname.replace(/^\/+/, "");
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
