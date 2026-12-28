import type { FetchLike } from "./fetch_like.ts";
import type { DuckDBConnection } from "@duckdb/node-api";
import { Checkpointer, describeQuackQueries, startCheckpointRetry } from "./checkpoint.ts";
import { ChangeLog, changeStreamResponse } from "./changes.ts";
import { clientInfo, ignoresIp, type ClientInfo } from "./client_info.ts";
import type { CollectorConfig } from "./config.ts";
import type { CollectorDb } from "./db.ts";
import { notifyInstancePanels } from "./notify.ts";
import { parseOtlpLogs, parseOtlpMetrics, parseOtlpTraces } from "./otel.ts";
import {
  coverageFromLogRecord,
  parseNativeCoverage,
  parseProfiles,
  queryCoverage,
} from "./coverage.ts";
import {
  type CoverageRow,
  insertCoverage,
  insertEvents,
  insertLogs,
  insertMetrics,
  insertProfiles,
  insertSpans,
} from "./persist.ts";
import { parseThinMetrics } from "./metrics_fill.ts";
import { resolveInstance } from "./instance.ts";
import { proxyQuack, shouldProxyQuack, tokenFromQuackRequest } from "./quack.ts";
import { createRateLimiter } from "./ratelimit.ts";
import { ensureInstanceSchema } from "./schemas.ts";
import { readSdkJs } from "./sdk_js.ts";
import { parseOtlpProfiles } from "./otlp_profiles.ts";
import { parseEvent, validateBodySize, type EventRow } from "./validate.ts";
import { type DailySalt, isCookieless, openSalt, stampEvent, stampMetric, visitorId } from "./visitor_id.ts";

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
/** How long a browser may skip the preflight. Chromium caps it at 2 hours. */
const PREFLIGHT_HEADERS = { ...CORS_HEADERS, "access-control-max-age": "86400" };

function isIngestCorsPath(pathname: string): boolean {
  return pathname === "/health" || pathname.startsWith("/v1/") || pathname === "/v1development/profiles";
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

function tooMany(retryAfterSec: number): Response {
  return new Response("too many requests", {
    status: 429,
    headers: { "retry-after": String(retryAfterSec) },
  });
}

export function startCollectorHttp(
  cfg: CollectorConfig,
  db: CollectorDb,
  fetchImpl: FetchLike = fetch,
  ensureSchema: (
    connection: DuckDBConnection,
    instance: string,
  ) => Promise<void> = ensureInstanceSchema,
  changes: ChangeLog = new ChangeLog(db.connection),
  salt: DailySalt = openSalt(cfg),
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
  const checkpointer = new Checkpointer(
    db.connection,
    cfg.duckdbPath === ":memory:" ? undefined : `${cfg.duckdbPath}.wal`,
    { describeBlockers: () => describeQuackQueries(db.connection) },
  );
  const stopCheckpointRetry = startCheckpointRetry(
    checkpointer,
    cfg.duckdbPath === ":memory:" ? undefined : `${cfg.duckdbPath}.wal`,
  );
  const stopSaltRotation = salt.startRotation();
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
    // SSE clients can sit quiet between ingest batches; the stream sends a
    // keep-alive every 15s, which is longer than Bun's 10s default.
    idleTimeout: 255,
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (isIngestCorsPath(url.pathname) && req.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: PREFLIGHT_HEADERS });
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
      if (req.method === "GET" && url.pathname === "/ws/events") {
        const token = tokenFromQuackRequest(req);
        const instance = token ? cfg.instanceByQuackToken.get(token) : undefined;
        if (!instance) return new Response("unauthorized", { status: 401 });
        return changeStreamResponse(req, changes, instance);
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
        const isCoverageRead = req.method === "GET" && url.pathname === "/v1/coverage";
        if (req.method !== "POST" && !isCoverageRead) {
          return new Response("not found", { status: 404 });
        }
        const client = clientInfo(req.headers, srv.requestIP(req)?.address, {
          trustProxy: cfg.trustProxy,
          ipHeader: cfg.clientIpHeader,
          countryHeader: cfg.countryHeader,
        });
        if (client.ip) {
          const sourceLimit = sourceLimiter.take(`ip:${client.ip}`);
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
        if (isCoverageRead) {
          const q = url.searchParams;
          try {
            const files = await queryCoverage(db.connection, resolved.instance, {
              traceId: q.get("trace_id"),
              requestKey: q.get("request_key"),
              scenario: q.get("scenario"),
              step: q.get("step"),
              service: q.get("service"),
              file: q.get("file"),
            });
            return Response.json({ files });
          } catch {
            return new Response("query failed", { status: 503 });
          }
        }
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
        const { ip } = client;
        const dailyId = () =>
          ip === undefined
            ? undefined
            : visitorId(salt.current(), {
                instance: resolved.instance,
                ip,
                userAgent: req.headers.get("user-agent") ?? "",
              });
        let ingest: IngestResult;
        try {
          ingest = await handleRoute(
            url.pathname,
            body,
            now,
            resolved.instance,
            cfg,
            db,
            { ...client, dailyId, ignored: ignoresIp(cfg.ignoreIps, ip) },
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
          if (ingest.accepted > 0) {
            // Never fails the request: the rows are stored already, and a
            // 5xx here made every SDK resend the batch.
            await checkpointer.run();
            if (ingest.inserted > 0) {
              await changes.record(resolved.instance, ingest.tables ?? [ingest.table]);
            }
            // Not awaited: a panel that is down or busy must not hold or fail
            // the ingest. The notify only speeds up the panel's refresh.
            void notifyInstancePanels(
              cfg.panelNotifyUrls,
              resolved.instance,
              fetchImpl,
              { internalToken: cfg.panelInternalToken },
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
      stopCheckpointRetry();
      stopSaltRotation();
      server.stop();
    },
  };
}

type IngestTable =
  | "events"
  | "metrics"
  | "otel_spans"
  | "otel_logs"
  | "function_coverage"
  | "profile_samples";
type IngestResult = {
  accepted: number;
  inserted: number;
  table: IngestTable;
  /** Tables that changed when one request writes more than one. */
  tables?: IngestTable[];
};

type Visitor = ClientInfo & {
  /** The id for this visitor today, for events and metrics sent without cookies. */
  dailyId: () => string | undefined;
  /** On COLLECTOR_IGNORE_IPS: cookieless events and metrics are dropped. */
  ignored: boolean;
};

async function handleRoute(
  path: string,
  body: unknown,
  now: Date,
  instance: string,
  cfg: CollectorConfig,
  db: CollectorDb,
  visitor: Visitor,
): Promise<IngestResult> {
  const { dailyId, ignored, ...client } = visitor;
  const storeEvents = async (parsed: EventRow[]): Promise<IngestResult> => {
    const rows = parsed
      .filter((row) => !(ignored && isCookieless(row.context)))
      .map((row) => ({ ...stampEvent(row, client, dailyId), instance }));
    const result = await insertEvents(db, rows);
    return { accepted: rows.length, inserted: result.inserted, table: "events" };
  };
  if (path in TYPE_BY_PATH) {
    const parsed = parseEvent(body, now, TYPE_BY_PATH[path]);
    if (!parsed.ok) throw new Error(`400:${parsed.error}`);
    return storeEvents([parsed.row]);
  }
  if (path === "/v1/batch") {
    const batch = (body as { batch?: unknown[] })?.batch;
    if (!Array.isArray(batch)) throw new Error("400:batch required");
    const rows: EventRow[] = [];
    for (const item of batch) {
      const parsed = parseEvent(item, now);
      if (!parsed.ok) throw new Error(`400:${parsed.error}`);
      rows.push(parsed.row);
    }
    return storeEvents(rows);
  }
  if (path === "/v1/metrics") {
    if (body && typeof body === "object" && "resourceMetrics" in body) {
      const parsed = parseOtlpMetrics(body, now, cfg.histogramBounds);
      if (!parsed.ok) throw new Error("400:invalid otlp metrics");
      const result = await insertMetrics(db, parsed.rows.map((row) => ({ ...row, instance })));
      return { accepted: parsed.rows.length, inserted: result.inserted, table: "metrics" };
    }
    const parsed = parseThinMetrics(body, now, cfg.histogramBounds);
    if (!parsed.ok) throw new Error(`400:${parsed.error}`);
    const rows = parsed.rows
      .filter((row) => !(ignored && isCookieless(row.attributes)))
      .map((row) => ({ ...stampMetric(row, dailyId), instance }));
    const result = await insertMetrics(db, rows);
    return { accepted: rows.length, inserted: result.inserted, table: "metrics" };
  }
  if (path === "/v1/traces") {
    const parsed = parseOtlpTraces(body, now);
    if (!parsed.ok) throw new Error("400:invalid otlp traces");
    const result = await insertSpans(db, parsed.rows.map((row) => ({ ...row, instance })));
    return { accepted: parsed.rows.length, inserted: result.inserted, table: "otel_spans" };
  }
  if (path === "/v1/logs") {
    const parsed = parseOtlpLogs(body, now);
    if (!parsed.ok) throw new Error("400:invalid otlp logs");
    // Function Coverage rides in on log records (Stalker S2). Those go to
    // function_coverage; every other record stays an otel_logs row.
    const logRows: typeof parsed.rows = [];
    const coverage: CoverageRow[] = [];
    for (const row of parsed.rows) {
      const cov = coverageFromLogRecord(row.payload as Record<string, unknown>, now);
      if (cov === null) logRows.push(row);
      else if ("ok" in cov) throw new Error(`400:${cov.error}`);
      else coverage.push(...cov);
    }
    const logResult = await insertLogs(db, logRows.map((row) => ({ ...row, instance })));
    const covResult = await insertCoverage(db, coverage.map((row) => ({ ...row, instance })));
    const tables: IngestTable[] = [];
    if (logResult.inserted > 0) tables.push("otel_logs");
    if (covResult.inserted > 0) tables.push("function_coverage");
    return {
      accepted: logRows.length + coverage.length,
      inserted: logResult.inserted + covResult.inserted,
      table: "otel_logs",
      tables,
    };
  }
  if (path === "/v1/coverage") {
    const parsed = parseNativeCoverage(body, now);
    if (!parsed.ok) throw new Error(`400:${parsed.error}`);
    const result = await insertCoverage(db, parsed.rows.map((row) => ({ ...row, instance })));
    return { accepted: parsed.rows.length, inserted: result.inserted, table: "function_coverage" };
  }
  if (path === "/v1development/profiles" || path === "/v1/development/profiles") {
    const parsed = parseOtlpProfiles(body, now);
    if (!parsed.ok) throw new Error(`400:${parsed.error}`);
    const result = await insertProfiles(db, parsed.rows.map((row) => ({ ...row, instance })));
    return { accepted: parsed.rows.length, inserted: result.inserted, table: "profile_samples" };
  }
  if (path === "/v1/profiles") {
    const parsed = parseProfiles(body, now);
    if (!parsed.ok) throw new Error(`400:${parsed.error}`);
    const result = await insertProfiles(db, parsed.rows.map((row) => ({ ...row, instance })));
    return { accepted: parsed.rows.length, inserted: result.inserted, table: "profile_samples" };
  }
  throw new Error("400:unknown path");
}
