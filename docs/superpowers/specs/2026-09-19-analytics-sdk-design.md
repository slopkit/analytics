# Analytics SDK

Date: 2026-09-19

A published HTTP SDK for Segment-shaped events and thin metrics. Apps on the web and on servers call it. It POSTs JSON to a collector. It never opens DuckDB and never accepts a file path.

This extends `2026-09-13-product-analytics-design.md`. Vocabulary is in `CONTEXT.md`.

The current `packages/client` stub (`createClient`, `@product-analytics/client`) goes away.

## Goals

- One npm package, `@slopkit/analytics`, that runs in browsers and on servers (Bun, Node, or any runtime with `fetch` and `btoa`).
- Two call surfaces, `events` and `metrics`, from one `createAnalytics({ host })`.
- One in-memory queue shared by both surfaces. `flush()` is the only sender.
- Work against a local collector at `http://127.0.0.1:7410` and against a hosted collector that requires a write key.
- Let a browser page on another origin POST to a local collector. That means CORS on collector `/health` and `/v1`.

## Non-goals

- A second init (`createEvents` / `createMetrics`) or a second package.
- Persisting `userId` / `anonymousId` (no cookies, no `localStorage`).
- OTLP traces or logs. This SDK does not call `/v1/traces` or `/v1/logs`.
- Opening DuckDB, Quack, or any file.
- Writing the collector database from the app process.
- Browser `ATTACH` to collector Quack.
- Retry storms on 400 / 401 / 413.
- A consent prompt or opt-out switch in the SDK. Relay opt-out stays on the collector.

## Package

Path: `packages/analytics`. Name: `@slopkit/analytics`. Workspace entry replaces `packages/client`.

Root export:

```ts
export const LOCAL_COLLECTOR = "http://127.0.0.1:7410";

export function createAnalytics(opts: {
  host: string;
  writeKey?: string;
  flushIntervalMs?: number;
  fetchImpl?: typeof fetch;
}): Analytics;
```

`host` is required. `LOCAL_COLLECTOR` is the documented value for a laptop collector. JSDoc on `createAnalytics` says:

- Local daemon: pass `LOCAL_COLLECTOR`. Omit `writeKey` when that collector has no key map.
- Hosted collector: pass the public `/v1` origin and the instance write key.

`flushIntervalMs` defaults to `1000`. `0` disables the timer. `fetchImpl` is for tests.

`createAnalytics` returns:

```ts
type Analytics = {
  events: {
    track(body: EventCall): void;
    identify(body: EventCall): void;
    page(body: EventCall): void;
    screen(body: EventCall): void;
    group(body: EventCall): void;
    alias(body: EventCall): void;
  };
  metrics: {
    record(name: string, value: number, opts?: MetricOpts): void;
    recordMany(points: MetricPoint[]): void;
  };
  flush(): Promise<void>;
  close(): void;
};
```

Event and metric payload types live next to these methods. There is no second factory.

`EventCall` is the Segment fields the collector stores: `userId` / `anonymousId` (one required), optional `event`, `properties`, `traits`, `context`, `messageId`, `timestamp`. `track` also requires `event`. Extra keys are sent on the JSON object. The collector keeps only those columns.

`MetricOpts` / `MetricPoint` are `name` (required on a point), `value` (finite number), optional `unit`, `attributes`, `time`, `type`, `messageId`.

`close()` clears the flush timer. Call it in tests and when a server process is done.

Strip trailing slashes from `host` so `{host}/v1/batch` does not become `http://127.0.0.1:7410//v1/batch`.

## Queue

`track` / `identify` / `page` / `screen` / `group` / `alias` / `record` / `recordMany` only enqueue. They do not fetch.

Each item is `{ kind: "event" | "metric", body }`.

On enqueue, if the caller omitted them, the SDK sets `messageId` to `crypto.randomUUID()` and `timestamp` (events) or `time` (metrics) to `new Date().toISOString()`. The collector already treats a duplicate `messageId` as success, so a flush that wrote and then looked like a network failure will not insert twice.

The SDK sets `type` from the event method (`track`, `identify`, …). It does not invent a third bag. Event `properties` / `traits` / `context` and metric `attributes` keep those wire names.

Caller must pass `userId` or `anonymousId` on every event. The SDK does not fill identity.

A single event or metric whose JSON is larger than 32_768 bytes is dropped at enqueue. A metric with a non-finite `value` is dropped at enqueue. Neither is queued.

## Flush

`flush()` on an empty queue resolves immediately.

If a flush is already in flight, a second `flush()` waits for it, then snapshots whatever is still queued. Two flushes must not POST the same snapshot.

`flush()` snapshots the queue (later enqueues stay for the next flush), splits by `kind`, packs chunks, and POSTs:

- Events: `POST {host}/v1/batch` with `{ batch: Event[] }`. Each request body at most 4_194_304 bytes.
- Metrics: `POST {host}/v1/metrics` with `{ metrics: Point[] }`. Each request body at most 32_768 bytes.

Packing is greedy. Add the next item while `JSON.stringify` of the envelope stays under the cap.

Event and metric chunks POST in parallel (`Promise.all`). `Content-Type` is `application/json`. If `writeKey` is set, `Authorization` is `Basic ` + `btoa(`${writeKey}:`)`. Do not use `Buffer`.

The 1s timer (when enabled) and, in a browser, `pagehide` and `visibilitychange` (hidden) also call flush. Those callers catch errors and leave retryable items queued. They do not throw. Browser flushes use `fetch` with `keepalive: true` so the write key still goes out. `sendBeacon` cannot set `Authorization`.

A server must `await flush()` before exit. The timer is not a substitute.

### Chunk errors

Apply per chunk after the POST returns or throws:

| Outcome | Requeue that chunk | `flush()` |
| --- | --- | --- |
| Network error or any 5xx | yes | reject |
| 401 | no | reject |
| 400, 413, or any other 4xx | no | reject |
| 200 | no (done) | continue |

If events succeed and metrics fail, only the failed chunks go back. Same for one failed chunk among several.

An explicit `await flush()` rejects with the first error after those rules. Timer and page-lifecycle flushes swallow the error.

## Collector CORS

Browser pages are other origins. Without CORS they cannot POST to `127.0.0.1:7410`.

Handle `OPTIONS` on `/health` and `/v1/*` **before** write-key checks. Return 204 with:

```
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: GET, POST, OPTIONS
Access-Control-Allow-Headers: authorization, content-type
```

Every actual `GET /health` and `POST /v1/*` response includes the same `Access-Control-Allow-Origin: *` (and the allow-methods / allow-headers headers).

Do not put these headers on Quack proxy routes.

## Tests

Queue tests mock `fetch`:

- Events and metrics share one queue. One `flush` POSTs `/v1/batch` and `/v1/metrics`.
- Chunking respects 4 MiB (events) and 32 KiB (metrics).
- `messageId` is unchanged when a 503 chunk is flushed again.
- 503 requeues. 400, 401, and 413 do not.
- An oversized item is dropped at enqueue.
- Write key encoding uses `btoa`, not `Buffer`.
- `LOCAL_COLLECTOR` is `http://127.0.0.1:7410`.

Collector integration: `startCollector` + `createAnalytics({ host })` + `flush` writes a `track` and a `record` that `SELECT` back from DuckDB.

CORS: `OPTIONS /v1/track` with `Origin` and `Access-Control-Request-Headers: authorization, content-type` returns the headers above, including when the collector has a write-key map. A `POST` with `Origin` still returns 200 and `Access-Control-Allow-Origin: *`.

## Docs and call sites

Add a short **SDK** entry to `CONTEXT.md`. The SDK POSTs to the collector. It is not the panel, and it is not a Quack client.

`USAGE.md` gets a `createAnalytics` example next to the curl examples.

`samples/demo/seed.ts` stays on raw `fetch`. It is a bulk loader and already posts its own batches.

Update the roadmap line that says every `packages/client` caller needs `writeKey`. The SDK omits the header when `writeKey` is unset, which is correct for a keyless local collector and 401s on a hosted map.
