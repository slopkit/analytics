import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { type UiImportMap, uiFileUrl } from "./importmap.ts";

const MIME: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
};

export function resolvePanelUiRoot(cacheDir: string, vendor: string): string {
  const cached = join(cacheDir, "panel-ui");
  return loadImportMap(cached) ? cached : vendor;
}

export function loadImportMap(root: string): UiImportMap | undefined {
  const file = join(root, "importmap.json");
  if (!existsSync(file)) return;
  const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<UiImportMap>;
  if (!parsed.imports || typeof parsed.imports !== "object") return;
  return { imports: parsed.imports, css: Array.isArray(parsed.css) ? parsed.css : [] };
}

export function servePanelUi(root: string, pathname: string): Response {
  const rel = pathname.replace(/^\/panel-ui\/?/, "");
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

export type UiFetch = (url: string) => Promise<Response>;

function listedFiles(map: UiImportMap): string[] {
  return [...new Set([...Object.values(map.imports), ...map.css])];
}

export async function trySyncPanelUi(origin: string, dest: string, token = ""): Promise<void> {
  if (!origin) return;
  try {
    await syncPanelUi(origin, dest, gitlabUiFetch(token));
  } catch (err) {
    console.warn(`panel-ui sync failed: ${err instanceof Error ? err.message : err}`);
  }
}

export function gitlabUiFetch(token = ""): UiFetch {
  const headers: Record<string, string> = {};
  if (token) headers["PRIVATE-TOKEN"] = token;
  return (url) => fetch(url, { headers });
}

async function listedFromOrigin(origin: string, fetchUi: UiFetch, map: UiImportMap): Promise<string[]> {
  const filesRes = await fetchUi(uiFileUrl(origin, "./files.json"));
  if (filesRes.ok) {
    const files = (await filesRes.json()) as unknown;
    if (Array.isArray(files)) return files.filter((f): f is string => typeof f === "string");
  }
  return listedFiles(map);
}

export async function syncPanelUi(
  origin: string,
  dest: string,
  fetchUi: UiFetch = fetch,
): Promise<UiImportMap> {
  const importmapRes = await fetchUi(uiFileUrl(origin, "./importmap.json"));
  if (!importmapRes.ok) throw new Error(`panel-ui importmap ${importmapRes.status}`);
  const map = (await importmapRes.json()) as UiImportMap;
  if (!map.imports) throw new Error("panel-ui importmap missing imports");
  const css = map.css ?? [];
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, "importmap.json"), JSON.stringify({ imports: map.imports, css }));
  for (const rel of await listedFromOrigin(origin, fetchUi, { imports: map.imports, css })) {
    if (rel === "importmap.json" || rel === "./importmap.json") continue;
    const res = await fetchUi(uiFileUrl(origin, rel));
    if (!res.ok) throw new Error(`panel-ui ${rel} ${res.status}`);
    const destFile = join(dest, rel.replace(/^\.\//, ""));
    mkdirSync(dirname(destFile), { recursive: true });
    writeFileSync(destFile, Buffer.from(await res.arrayBuffer()));
  }
  return { imports: map.imports, css };
}
