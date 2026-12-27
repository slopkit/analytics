import type { ViteDevServer } from "vite";
import { applyCatalogViews, loadCatalog, validateCatalog } from "./catalog.ts";
import { InvalidCatalogFieldError } from "./catalog_field.ts";
import {
  cacheEntryFromError,
  materialize,
  materializeCollectorTables,
  referencedCollectorTables,
  shouldFetch,
  writeIndex,
  type CacheEntry,
} from "./cache.ts";
import type { PanelConfig } from "./config.ts";
import { applyHouseMacros, reattachCollector, withPanelLock, type PanelDb } from "./db.ts";
import { ensurePanelRepo, panelRepoStatus, repoHead } from "./git.ts";
import { inferEvents, inferMetrics, promoteEvent, promoteMetric, structBody } from "./infer.ts";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { discoverQueries } from "./queries.ts";
import { loadImportMap, resolvePanelUiRoot, servePanelUi, trySyncPanelUi } from "./panel_ui.ts";
import {
  internalRequestAuthorized,
  isInternalPath,
  unauthorizedInternal,
} from "./internal_guard.ts";
import { isSpaPath } from "./spa_path.ts";
import { panelStubHtml } from "./stub_html.ts";
import { buildPanelUi, distResponse, existingPanelDist, panelUiDir } from "./ui_dist.ts";
import { viteAsset, vitePage } from "./vite.ts";

const panelRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

export type PanelState = {
  cfg: PanelConfig;
  db: PanelDb;
  panelCatalog: string;
  entries: CacheEntry[];
};

export function refresh(state: PanelState, name?: string): Promise<void> {
  return withPanelLock(state.db, () => refreshUnlocked(state, name));
}

async function refreshUnlocked(state: PanelState, name?: string) {
  const catalog = loadCatalog(state.cfg.repoRoot);
  validateCatalog(catalog);
  await applyHouseMacros(state.db.connection);
  await reattachCollector(
    state.db.connection,
    {
      quackUri: state.cfg.quackUri,
      token: state.cfg.quackToken,
      filePath: state.cfg.collectorDuckdbPath || undefined,
    },
    state.cfg.instance,
  );
  const queries = discoverQueries([
    { root: panelRoot, pagesDir: "system-pages" },
    { root: state.cfg.repoRoot },
  ]);
  const selected = name ? queries.filter((q) => q.name === name) : queries;
  if (name && selected.length === 0) {
    throw new Error(`unknown cache ${name}`);
  }
  const tables = [
    ...new Set(
      (
        await Promise.all(selected.map((q) => referencedCollectorTables(state.db.connection, q.sql)))
      ).flat(),
    ),
  ];
  if (tables.length) {
    await materializeCollectorTables(
      state.db.connection,
      state.panelCatalog,
      state.cfg.cacheDir,
      `_src.${state.cfg.instance}`,
      tables,
    );
  }
  await applyCatalogViews(state.db.connection, catalog);
  const prevByName = new Map(state.entries.map((e) => [e.name, e]));
  const updated = new Map<string, CacheEntry>();
  for (const q of selected) {
    const prev = prevByName.get(q.name);
    try {
      updated.set(
        q.name,
        await materialize(
          state.db.connection,
          state.panelCatalog,
          q.name,
          q.sql,
          state.cfg.cacheDir,
          (prev?.generation ?? 0) + 1,
        ),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      updated.set(q.name, cacheEntryFromError(prev, q.name, message, new Date().toISOString()));
    }
  }
  const entries = name
    ? [
        ...state.entries.filter((e) => !updated.has(e.name)),
        ...selected.map((q) => updated.get(q.name)!),
      ]
    : selected.map((q) => updated.get(q.name)!);
  writeIndex(state.cfg.cacheDir, entries);
  state.entries = entries;
}

function jsonSafe(value: unknown): unknown {
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? Number(v) : v)),
  );
}

export type PanelUi = { vite: ViteDevServer } | { dist: string };

type PanelBoot = { state: PanelState; ui: PanelUi };

async function pullPanelRepo(boot: PanelBoot): Promise<Response> {
  const { cfg } = boot.state;
  if (cfg.repoUrl) {
    const ensured = await ensurePanelRepo(cfg.repoRoot, cfg.repoUrl, cfg.repoBranch);
    if (!ensured.ok) {
      const message =
        "conflicts" in ensured ? `rebase conflict: ${ensured.conflicts.join(", ")}` : ensured.message;
      return new Response(message, { status: 500 });
    }
    if ("dist" in boot.ui && existingPanelDist(boot.ui.dist)) {
      const head = repoHead(cfg.repoRoot);
      if (!existingPanelDist(boot.ui.dist, head)) {
        boot.ui = { dist: await buildPanelUi(cfg.repoRoot, boot.ui.dist) };
      }
    }
  }
  await trySyncPanelUi(cfg.panelUiOrigin ?? "", join(cfg.cacheDir, "panel-ui"), cfg.panelUiToken ?? "");
  return Response.json(panelRepoStatus(cfg.repoRoot, cfg.repoUrl, cfg.repoBranch));
}

type NotifyQueue = { kick(state: PanelState): void };

// The collector POSTs once per ingest batch. Refresh takes long enough that
// batches overlap, so run at most one refresh and fold every notification
// that arrives meanwhile into the next pass.
function createNotifyQueue(): NotifyQueue {
  let scheduled = false;
  let running: Promise<void> | undefined;
  let latest: PanelState | undefined;
  const kick = (state: PanelState) => {
    latest = state;
    scheduled = true;
    if (running) return;
    running = (async () => {
      while (scheduled) {
        scheduled = false;
        try {
          await refresh(state);
        } catch (err) {
          console.error(
            `panel notify refresh failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    })().finally(() => {
      running = undefined;
      // A notification can land between the loop's last check and this
      // callback; start a fresh pass instead of dropping it.
      if (scheduled && latest) kick(latest);
    });
  };
  return { kick };
}

export function startPanelHttp(
  bind: Pick<PanelConfig, "httpHost" | "httpPort" | "internalToken">,
  boot: Promise<PanelBoot>,
): { url: string; stop(): void } {
  let ready: PanelBoot | undefined;
  let error: Error | undefined;
  void boot.then((value) => {
    ready = value;
  }).catch((err) => {
    error = err instanceof Error ? err : new Error(String(err));
  });
  const notify = createNotifyQueue();
  const server = Bun.serve({
    hostname: bind.httpHost,
    port: bind.httpPort,
    // The panel queues reads behind a refresh. Bun's 10s default closed the
    // socket before a slow materialize finished and the browser showed 502.
    idleTimeout: 120,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.method === "GET" && url.pathname === "/health") {
        return new Response("ok");
      }
      if (isInternalPath(url.pathname) && !internalRequestAuthorized(req, bind.internalToken)) {
        return unauthorizedInternal();
      }
      if (error) return new Response(error.message, { status: 500 });
      if (!ready) return new Response("starting", { status: 503 });
      return panelFetch(ready, notify, req, url);
    },
  });
  return {
    url: `http://${bind.httpHost}:${server.port}`,
    stop() {
      server.stop();
    },
  };
}

async function panelFetch(
  boot: PanelBoot,
  notify: NotifyQueue,
  req: Request,
  url: URL,
): Promise<Response> {
      const { state, ui } = boot;
      if (url.pathname.startsWith("/v1/")) {
        const dest = `${state.cfg.collectorUrl}${url.pathname}${url.search}`;
        return fetch(dest, {
          method: req.method,
          headers: req.headers,
          body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
        });
      }
      if (req.method === "POST" && url.pathname === "/internal/notify") {
        // Acknowledge ingest immediately; the refresh runs in the background
        // and coalesces the rest of the burst.
        notify.kick(state);
        return new Response(null, { status: 202 });
      }
      if (req.method === "GET" && url.pathname === "/api/repo") {
        return Response.json(panelRepoStatus(state.cfg.repoRoot, state.cfg.repoUrl, state.cfg.repoBranch));
      }
      if (
        req.method === "POST" &&
        (url.pathname === "/api/repo/pull" || url.pathname === "/internal/repo-pull")
      ) {
        return pullPanelRepo(boot);
      }
      if (url.pathname === "/api/infer") {
        return withPanelLock(state.db, async () => {
          const catalog = loadCatalog(state.cfg.repoRoot);
          return Response.json({
            events: await inferEvents(state.db.connection, catalog.events),
            metrics: await inferMetrics(state.db.connection, catalog.metrics),
          });
        });
      }
      if (req.method === "POST" && url.pathname === "/api/promote") {
        const invalid = () => new Response("invalid promote request", { status: 400 });
        let body: unknown;
        try {
          body = await req.json();
        } catch {
          return invalid();
        }
        if (typeof body !== "object" || body === null || Array.isArray(body)) return invalid();
        const request = body as Record<string, unknown>;
        const kind = request.kind;
        const name = request.name;
        const keys = request.keys;
        if (
          (kind !== "event" && kind !== "metric") ||
          typeof name !== "string" ||
          typeof keys !== "object" ||
          keys === null ||
          Array.isArray(keys) ||
          !Object.values(keys).every((value) => typeof value === "string")
        ) {
          return invalid();
        }
        const fields = keys as Record<string, string>;
        try {
          structBody(fields);
          validateCatalog(loadCatalog(state.cfg.repoRoot));
        } catch (err) {
          if (err instanceof InvalidCatalogFieldError) return invalid();
          throw err;
        }
        try {
          const rel =
            kind === "event"
              ? promoteEvent(state.cfg.repoRoot, name, fields)
              : promoteMetric(state.cfg.repoRoot, name, fields);
          await refresh(state);
          return Response.json({ path: rel });
        } catch (err) {
          if (err instanceof InvalidCatalogFieldError) return invalid();
          throw err;
        }
      }
      if (url.pathname === "/cache/index.json") {
        return Response.json(state.entries);
      }
      if (req.method === "POST" && url.pathname === "/api/cache/refresh") {
        await refresh(state);
        return Response.json(state.entries);
      }
      if (req.method === "POST" && url.pathname.startsWith("/api/cache/refresh/")) {
        const name = url.pathname.slice("/api/cache/refresh/".length);
        try {
          await refresh(state, name);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (message.startsWith("unknown cache ")) return new Response("missing", { status: 404 });
          throw err;
        }
        return Response.json(state.entries);
      }
      if (url.pathname.startsWith("/api/cache/")) {
        const name = url.pathname.slice("/api/cache/".length);
        const entry = state.entries.find((e) => e.name === name);
        if (!entry) return new Response("missing", { status: 404 });
        if (!shouldFetch(entry, state.cfg.maxBytes, state.cfg.maxRows)) {
          return Response.json({ error: "over gate", entry }, { status: 413 });
        }
        return withPanelLock(state.db, async () => {
          const reader = await state.db.connection.runAndReadAll(
            `SELECT * FROM "${state.panelCatalog}".cache.${name}`,
          );
          return Response.json(jsonSafe(reader.getRowObjectsJS()));
        });
      }
      const uiRoot = resolvePanelUiRoot(state.cfg.cacheDir, panelUiDir);
      if (url.pathname.startsWith("/panel-ui/")) {
        return servePanelUi(uiRoot, url.pathname);
      }
      if ("dist" in ui) {
        if (isSpaPath(url.pathname)) {
          const map = loadImportMap(uiRoot);
          if (!map) return new Response("panel-ui missing", { status: 503 });
          return distResponse(ui.dist, url.pathname, panelStubHtml(map));
        }
        return distResponse(ui.dist, url.pathname);
      }
      if (isSpaPath(url.pathname)) {
        return vitePage(ui.vite, url.pathname);
      }
      const asset = await viteAsset(ui.vite, url.pathname + url.search);
      if (asset) return asset;
      return new Response("not found", { status: 404 });
}
