import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer, type ViteDevServer } from "vite";
import { hoistImports, shouldHoist } from "./hoist_imports.ts";

const here = dirname(fileURLToPath(import.meta.url));
const panelRoot = join(here, "..");

export function viteServerOptions(env: Record<string, string | undefined> = process.env) {
  const repo = env.PANEL_REPO_DIR ?? join(panelRoot, "../template");
  return {
    middlewareMode: true,
    hmr: !["0", "false", "no"].includes((env.PANEL_VITE_HMR ?? "").toLowerCase()),
    fs: { allow: [panelRoot, repo] },
  };
}

export async function startVite(): Promise<ViteDevServer> {
  return createServer({
    configFile: join(panelRoot, "vite.config.ts"),
    root: panelRoot,
    server: viteServerOptions(),
    appType: "custom",
  });
}

export async function vitePage(vite: ViteDevServer, url: string): Promise<Response> {
  const raw = readFileSync(join(panelRoot, "index.html"), "utf8");
  let html = await vite.transformIndexHtml(url, raw);
  if (!viteServerOptions().hmr) {
    html = html.replace(/<script type="module" src="\/@vite\/client"><\/script>\s*/g, "");
  }
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

function viteModuleId(url: string): string {
  const id = url.startsWith("/@id/") ? url.slice("/@id/".length) : url;
  const pathOnly = id.split("?")[0] ?? id;
  if (pathOnly.startsWith("virtual:page/") && pathOnly.endsWith(".mdx.js")) {
    return pathOnly.slice(0, -3);
  }
  return id;
}

function mimeFor(path: string): string {
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".map")) return "application/json";
  return "text/javascript; charset=utf-8";
}

export async function viteAsset(vite: ViteDevServer, url: string): Promise<Response | null> {
  const pathOnly = url.split("?")[0] ?? url;
  if (pathOnly.startsWith("/@fs/") && !pathOnly.endsWith(".mdx") && !pathOnly.endsWith(".tsx")) {
    const file = pathOnly.slice("/@fs/".length);
    if (existsSync(file) && (file.endsWith(".css") || file.endsWith(".map"))) {
      return new Response(readFileSync(file), { headers: { "content-type": mimeFor(file) } });
    }
  }
  const id = viteModuleId(url);
  try {
    const result = await vite.transformRequest(id);
    if (!result) return null;
    const body = shouldHoist(result.code) ? hoistImports(result.code) : result.code;
    return new Response(body, {
      headers: {
        "content-type": "text/javascript; charset=utf-8",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.stack ?? err.message : String(err);
    return new Response(message, { status: 500, headers: { "content-type": "text/plain" } });
  }
}
