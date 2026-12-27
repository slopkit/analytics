import { authorizationHeader } from "./auth.ts";
import { jsonByteLength, packChunks } from "./chunk.ts";
import { bindPageLifecycle } from "./lifecycle.ts";
export {
  LOCAL_COLLECTOR,
  SINGLE_ITEM_MAX_BYTES,
  EVENT_BATCH_MAX_BYTES,
  METRIC_BATCH_MAX_BYTES,
} from "./types.ts";
export type {
  AnalyticsOptions,
  EventCall,
  FetchLike,
  MetricOpts,
  MetricPoint,
} from "./types.ts";

import {
  EVENT_BATCH_MAX_BYTES,
  METRIC_BATCH_MAX_BYTES,
  SINGLE_ITEM_MAX_BYTES,
  type AnalyticsOptions,
  type EventCall,
  type MetricOpts,
  type MetricPoint,
} from "./types.ts";

type Kind = "event" | "metric";
type Queued = { kind: Kind; body: Record<string, unknown> };

function trimHost(host: string): string {
  return host.replace(/\/+$/, "");
}

/**
 * Create an analytics client for a local or hosted collector.
 *
 * Local daemon: pass `LOCAL_COLLECTOR`. Omit `writeKey` when that collector
 * has no key map.
 * Hosted collector: pass the public `/v1` origin and the instance write key.
 */
export function createAnalytics(opts: AnalyticsOptions) {
  const host = trimHost(opts.host);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const flushIntervalMs = opts.flushIntervalMs ?? 1000;
  const keepalive = typeof document !== "undefined";
  let queue: Queued[] = [];

  function enqueue(kind: Kind, body: Record<string, unknown>) {
    if (kind === "metric" && (typeof body.value !== "number" || !Number.isFinite(body.value))) {
      return;
    }
    if (kind === "event") {
      const hasIdentity = Boolean(body.userId) || Boolean(body.anonymousId);
      if (!hasIdentity) return;
      if (body.type === "track" && (typeof body.event !== "string" || body.event.trim() === "")) {
        return;
      }
    }
    const next = { ...body };
    if (!next.messageId) next.messageId = crypto.randomUUID();
    if (kind === "event" && !next.timestamp) next.timestamp = new Date().toISOString();
    if (kind === "metric" && !next.time) next.time = new Date().toISOString();
    if (jsonByteLength(next) > SINGLE_ITEM_MAX_BYTES) return;
    if (kind === "metric" && jsonByteLength({ metrics: [next] }) > METRIC_BATCH_MAX_BYTES) return;
    queue.push({ kind, body: next });
  }

  function eventMethod(type: string) {
    return (body: EventCall) => enqueue("event", { ...body, type });
  }

  let flush: () => Promise<void>;
  const flushQuiet = () => {
    void flush().catch(() => {});
  };

  async function post(path: string, body: unknown) {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      ...authorizationHeader(opts.writeKey),
    };
    return fetchImpl(`${host}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      keepalive,
    });
  }

  function retriable(status: number): boolean {
    return status >= 500;
  }

  async function postChunk(
    path: string,
    body: unknown,
    items: Queued[],
    failed: Queued[],
  ): Promise<Error | null> {
    try {
      const res = await post(path, body);
      if (res.ok) return null;
      if (retriable(res.status)) failed.push(...items);
      return new Error(`${path} ${res.status}`);
    } catch (err) {
      failed.push(...items);
      return err instanceof Error ? err : new Error(String(err));
    }
  }

  let tail: Promise<void> = Promise.resolve();

  function runFlush(): Promise<void> {
    const run = tail.then(() => flushOnce());
    tail = run.catch(() => {});
    return run;
  }
  flush = runFlush;

  let timer: ReturnType<typeof setInterval> | undefined;
  if (flushIntervalMs > 0) {
    timer = setInterval(flushQuiet, flushIntervalMs);
    (timer as { unref?: () => void }).unref?.();
  }
  // The page may be gone before a flush in flight ends, so do not wait for it.
  const unbindPage = bindPageLifecycle(() => {
    void flushOnce().catch(() => {});
  });

  function close() {
    if (timer) clearInterval(timer);
    unbindPage();
  }

  async function flushOnce() {
    if (queue.length === 0) return;
    const snapshot = queue;
    queue = [];
    const events = snapshot.filter((i) => i.kind === "event");
    const metrics = snapshot.filter((i) => i.kind === "metric");
    const eventChunks = packChunks(
      events,
      EVENT_BATCH_MAX_BYTES,
      (batch) => ({ batch: batch.map((i) => i.body) }),
    );
    const metricChunks = packChunks(
      metrics,
      METRIC_BATCH_MAX_BYTES,
      (batch) => ({ metrics: batch.map((i) => i.body) }),
    );
    const failed: Queued[] = [];
    const errors = await Promise.all([
      ...eventChunks.map((chunk) =>
        postChunk("/v1/batch", { batch: chunk.map((i) => i.body) }, chunk, failed),
      ),
      ...metricChunks.map((chunk) =>
        postChunk(
          "/v1/metrics",
          { metrics: chunk.map((i) => i.body) },
          chunk,
          failed,
        ),
      ),
    ]);
    if (failed.length > 0) queue = [...failed, ...queue];
    const first = errors.find((e) => e);
    if (first) throw first;
  }

  return {
    events: {
      track: eventMethod("track"),
      identify: eventMethod("identify"),
      page: eventMethod("page"),
      screen: eventMethod("screen"),
      group: eventMethod("group"),
      alias: eventMethod("alias"),
    },
    metrics: {
      record(name: string, value: number, recordOpts?: MetricOpts) {
        enqueue("metric", { name, value, ...recordOpts });
      },
      recordMany(points: MetricPoint[]) {
        for (const point of points) enqueue("metric", { ...point });
      },
    },
    flush,
    close,
  };
}
