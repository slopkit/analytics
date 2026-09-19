import { authorizationHeader } from "./auth";
import { jsonByteLength, packChunks } from "./chunk";
export {
  LOCAL_COLLECTOR,
  SINGLE_ITEM_MAX_BYTES,
  EVENT_BATCH_MAX_BYTES,
  METRIC_BATCH_MAX_BYTES,
} from "./types";
export type {
  AnalyticsOptions,
  EventCall,
  MetricOpts,
  MetricPoint,
} from "./types";

import {
  EVENT_BATCH_MAX_BYTES,
  METRIC_BATCH_MAX_BYTES,
  SINGLE_ITEM_MAX_BYTES,
  type AnalyticsOptions,
  type EventCall,
  type MetricOpts,
  type MetricPoint,
} from "./types";

type Kind = "event" | "metric";
type Queued = { kind: Kind; body: Record<string, unknown> };

function trimHost(host: string): string {
  return host.replace(/\/+$/, "");
}

export function createAnalytics(opts: AnalyticsOptions) {
  const host = trimHost(opts.host);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const flushIntervalMs = opts.flushIntervalMs ?? 1000;
  void flushIntervalMs;
  let queue: Queued[] = [];

  function enqueue(kind: Kind, body: Record<string, unknown>) {
    if (kind === "metric" && !Number.isFinite(Number(body.value))) return;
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

  async function post(path: string, body: unknown) {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      ...authorizationHeader(opts.writeKey),
    };
    return fetchImpl(`${host}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  }

  async function flush() {
    if (queue.length === 0) return;
    const snapshot = queue;
    queue = [];
    const events = snapshot.filter((item) => item.kind === "event").map((item) => item.body);
    const metrics = snapshot.filter((item) => item.kind === "metric").map((item) => item.body);
    const eventChunks = packChunks(events, EVENT_BATCH_MAX_BYTES, (batch) => ({ batch }));
    const metricChunks = packChunks(metrics, METRIC_BATCH_MAX_BYTES, (batch) => ({
      metrics: batch,
    }));
    await Promise.all([
      ...eventChunks.map((batch) => post("/v1/batch", { batch })),
      ...metricChunks.map((batch) => post("/v1/metrics", { metrics: batch })),
    ]);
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
    close() {},
  };
}
