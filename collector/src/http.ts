import type { DuckDBConnection } from "@duckdb/node-api";
import type { CollectorConfig } from "./config";
import type { CollectorDb } from "./db";
import { notifyInstancePanels } from "./notify";
import { parseOtlpLogs, parseOtlpMetrics, parseOtlpTraces } from "./otel";
import { insertEvents, insertLogs, insertMetrics, insertSpans } from "./persist";
import { parseThinMetrics } from "./metrics_fill";
import { resolveInstance } from "./instance";
import { proxyQuack, shouldProxyQuack } from "./quack";
import { createRateLimiter } from "./ratelimit";
import { ensureInstanceSchema } from "./schemas";
import { readSdkJs } from "./sdk_js";
import { parseEvent, validateBodySize } from "./validate";

const TYPE_BY_PATH: Record<string, string> = {
  "/v1/track": "track",
  "/v1/identify": "identify",
  "/v1/page": "page",
  "/v1/screen": "screen",
  "/v1/group": "group",
  "/v1/alias": "alias",
};

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-expose-headers": "retry-after",
};

function isIngestCorsPath(pathname: string): boolean {
  return pathname === "/health" || pathname.startsWith("/v1/");
}

function withCors(res: Response, pathname: string): Response {
  if (!isIngestCorsPath(pathname)) return res;
  const headers = new Headers(res.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

/** Longest accepted forwarded address, so a header cannot bloat limiter keys. */
const MAX_SOURCE_LENGTH = 128;

type RequestIpServer = {
  requestIP(req: Request): { address: string } | null;
};

/**
 * The client address used for the per-source bucket: the first
 * `x-forwarded-for` entry when the collector trusts its proxy, the socket
 * address otherwise. `null` when neither is available, which skips the bucket.
 */
export function clientSource(
  req: Request,
  server: RequestIpServer,
  trustProxy: boolean,
): string | null {
  if (trustProxy) {
    const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
    if (forwarded) return forwarded.slice(0, MAX_SOURCE_LENGTH);
  }
  return server.requestIP(req)?.address ?? null;
}

function tooMany(retryAfterSec: number): Response {
  return new Response("too many requests", {
    status: 429,
    headers: { "retry-after": String(retryAfterSec) },
  });
}

export function startCollectorHttp(
  cfg: CollectorConfig,
  db: CollectorDb,
  fetchImpl: typeof fetch = fetch,
  ensureSchema: (
    connection: DuckDBConnection,
    instance: string,
  ) => Promise<void> = ensureInstanceSchema,
): { url: string; stop(): Promise<void> } {
  const knownInstances = [
    ...new Set([
      cfg.defaultInstance,
      ...cfg.writeKeyDigests.map((entry) => entry.instance),
      ...cfg.quackTokens.keys(),
      ...cfg.panelNotifyUrls.keys(),
    ]),
  ];
  const keyLimiter = createRateLimiter({ ratePerSec: cfg.rateLimitPerKey });
  const sourceLimiter = createRateLimiter({
    ratePerSec: cfg.rateLimitPerSource,
  });
  const confirmedSchemas = new Set<string>();
  const pendingSchemaEnsures = new Map<string, Promise<void>>();
  const ensureSchemaOnce = async (instance: string) => {
    if (confirmedSchemas.has(instance)) return;
    let pending = pendingSchemaEnsures.get(instance);
    if (!pending) {
      pending = ensureSchema(db.connection, instance)
        .then(() => {
          confirmedSchemas.add(instance);
        })
        .finally(() => {
          pendingSchemaEnsures.delete(instance);
        });
      pendingSchemaEnsures.set(instance, pending);
    }
    await pending;
  };
  const server = Bun.serve({
    hostname: cfg.httpHost,
    port: cfg.httpPort,
    async fetch(req, server) {
      const url = new URL(req.url);
      if (isIngestCorsPath(url.pathname) && req.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }
      if (req.method === "GET" && url.pathname === "/health") {
        return withCors(new Response("ok"), url.pathname);
      }
      if (req.method === "GET" && url.pathname === "/sdk.js") {
        return new Response(readSdkJs(), {
          headers: {
            "content-type": "application/javascript; charset=utf-8",
            "cache-control": "no-cache",
          },
        });
      }
      if (shouldProxyQuack(url.pathname, cfg.quackProxy)) {
        return proxyQuack(req, cfg.quackUri, {
          instance: cfg.defaultInstance,
          knownInstances,
          instanceByQuackToken: cfg.instanceByQuackToken,
          servedToken: cfg.servedQuackToken,
        });
      }
      const respond = async (): Promise<Response> => {
        if (req.method !== "POST") {
          return new Response("not found", { status: 404 });
        }
        const source = clientSource(req, server, cfg.trustProxy);
        if (source !== null) {
          const sourceLimit = sourceLimiter.take(`ip:${source}`);
          if (!sourceLimit.ok) return tooMany(sourceLimit.retryAfterSec);
        }
        const resolved = resolveInstance(
          req.headers.get("authorization"),
          cfg.writeKeyDigests,
          cfg.defaultInstance,
        );
        if (!resolved.ok) {
          return new Response("unauthorized", { status: 401 });
        }
        const keyLimit = keyLimiter.take(resolved.instance);
        if (!keyLimit.ok) return tooMany(keyLimit.retryAfterSec);
        const raw = await req.arrayBuffer();
        if (validateBodySize(raw.byteLength, url.pathname) === "too_large") {
          return new Response("too large", { status: 413 });
        }
        let body: unknown;
        try {
          body = JSON.parse(new TextDecoder().decode(raw));
        } catch {
          return new Response("invalid json", { status: 400 });
        }
        const now = new Date();
        let resolvedRows: number;
        try {
          resolvedRows = await handleRoute(
            url.pathname,
            body,
            now,
            resolved.instance,
            cfg,
            db,
          );
        } catch (err) {
          const msg = err instanceof Error ? err.message : "error";
          if (msg.startsWith("400:")) {
            return new Response(msg.slice(4), { status: 400 });
          }
          return new Response("persist failed", { status: 503 });
        }
        try {
          await ensureSchemaOnce(resolved.instance);
          if (resolvedRows > 0) {
            await db.connection.run("CHECKPOINT");
            await notifyInstancePanels(
              cfg.panelNotifyUrls,
              resolved.instance,
              fetchImpl,
            );
          }
          return Response.json({ success: true });
        } catch {
          return new Response("persist failed", { status: 503 });
        }
      };
      return withCors(await respond(), url.pathname);
    },
  });
  return {
    url: `http://${cfg.httpHost}:${server.port}`,
    async stop() {
      server.stop();
    },
  };
}

async function handleRoute(
  path: string,
  body: unknown,
  now: Date,
  instance: string,
  cfg: CollectorConfig,
  db: CollectorDb,
): Promise<number> {
  if (path in TYPE_BY_PATH) {
    const parsed = parseEvent(body, now, TYPE_BY_PATH[path]);
    if (!parsed.ok) throw new Error(`400:${parsed.error}`);
    await insertEvents(db, [{ ...parsed.row, instance }]);
    return 1;
  }
  if (path === "/v1/batch") {
    const batch = (body as { batch?: unknown[] })?.batch;
    if (!Array.isArray(batch)) throw new Error("400:batch required");
    const rows = [];
    for (const item of batch) {
      const parsed = parseEvent(item, now);
      if (!parsed.ok) throw new Error(`400:${parsed.error}`);
      rows.push({ ...parsed.row, instance });
    }
    await insertEvents(db, rows);
    return rows.length;
  }
  if (path === "/v1/metrics") {
    if (body && typeof body === "object" && "resourceMetrics" in body) {
      const parsed = parseOtlpMetrics(body, now, cfg.histogramBounds);
      if (!parsed.ok) throw new Error("400:invalid otlp metrics");
      await insertMetrics(db, parsed.rows.map((row) => ({ ...row, instance })));
      return parsed.rows.length;
    }
    const parsed = parseThinMetrics(body, now, cfg.histogramBounds);
    if (!parsed.ok) throw new Error(`400:${parsed.error}`);
    await insertMetrics(db, parsed.rows.map((row) => ({ ...row, instance })));
    return parsed.rows.length;
  }
  if (path === "/v1/traces") {
    const parsed = parseOtlpTraces(body, now);
    if (!parsed.ok) throw new Error("400:invalid otlp traces");
    await insertSpans(db, parsed.rows.map((row) => ({ ...row, instance })));
    return parsed.rows.length;
  }
  if (path === "/v1/logs") {
    const parsed = parseOtlpLogs(body, now);
    if (!parsed.ok) throw new Error("400:invalid otlp logs");
    await insertLogs(db, parsed.rows.map((row) => ({ ...row, instance })));
    return parsed.rows.length;
  }
  throw new Error("400:unknown path");
}
