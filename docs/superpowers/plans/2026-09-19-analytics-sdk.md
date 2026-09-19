# Analytics SDK Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship `@slopkit/analytics` so apps enqueue Segment events and thin metrics, flush them over HTTP to a local or hosted collector, and so a browser can POST to that collector thanks to CORS.

**Architecture:** Replace `packages/client` with `packages/analytics`. One `createAnalytics({ host })` owns a shared in-memory queue. `events.*` and `metrics.*` only enqueue. `flush()` snapshots, packs chunks, and POSTs `/v1/batch` and `/v1/metrics`. The collector answers `OPTIONS` and `/v1` + `/health` with CORS headers before write-key checks. No DuckDB in the SDK.

**Tech Stack:** Bun, TypeScript, `fetch`, `btoa`. Tests use `bun:test` and `startCollector` from `collector/tests/helpers.ts`.

**Spec:** `docs/superpowers/specs/2026-09-19-analytics-sdk-design.md`

## Global Constraints

- Package name is `@slopkit/analytics`. Path is `packages/analytics`. `@product-analytics/client` and `packages/client` are deleted.
- `host` is required. `LOCAL_COLLECTOR` is `"http://127.0.0.1:7410"`. Strip trailing slashes from `host`.
- `flush()` is the only sender. Event and metric methods only enqueue.
- Single item JSON cap is `32768` bytes. Event batch envelope cap is `4194304` bytes. Metrics envelope cap is `32768` bytes.
- Write key header is `Basic ` + `btoa(`${writeKey}:`)`. Do not use `Buffer`.
- Do not persist `userId` / `anonymousId`. Do not open DuckDB, Quack, or any file. Do not call `/v1/traces` or `/v1/logs`.
- CORS on `/health` and `/v1/*` only. Never on Quack proxy routes. `OPTIONS` is handled before write-key checks.
- Network error or any 5xx requeues that chunk. 401, 400, 413, and any other 4xx do not. Timer and page-lifecycle flushes swallow errors. Explicit `flush()` rejects.
- `flushIntervalMs` defaults to `1000`. `0` disables the timer. `samples/demo/seed.ts` stays on raw `fetch`.
- Product-agnostic: callers name events and metrics. Keep Segment `properties` / `traits` / `context` and OTLP-thin `attributes`. Do not invent a third bag.

---

## File structure

```
package.json                         workspaces: collector, panel, packages/analytics
deploy/collector.Dockerfile          COPY packages/analytics/package.json
deploy/panel.Dockerfile              COPY packages/analytics/package.json
CONTEXT.md                           SDK glossary entry
USAGE.md                             createAnalytics example
docs/ROADMAP.md                      drop packages/client write-key line
collector/src/http.ts                OPTIONS + CORS on /health and /v1
collector/tests/cors.test.ts         OPTIONS preflight and POST Origin
packages/analytics/package.json      name @slopkit/analytics
packages/analytics/src/types.ts      LOCAL_COLLECTOR, payload types, caps
packages/analytics/src/auth.ts       authorizationHeader()
packages/analytics/src/chunk.ts      packChunks()
packages/analytics/src/lifecycle.ts  bindPageLifecycle()
packages/analytics/src/index.ts      createAnalytics()
packages/analytics/tests/chunk.test.ts
packages/analytics/tests/queue.test.ts
packages/analytics/tests/live.test.ts
```

Delete `packages/client/**`.

---

### Task 1: Collector CORS

**Files:**
- Create: `collector/tests/cors.test.ts`
- Modify: `collector/src/http.ts`

**Interfaces:**
- Consumes: `startCollector` from `collector/tests/helpers.ts`
- Produces: `OPTIONS` on `/health` and `/v1/*` returns 204 with CORS headers before write-key checks. `GET /health` and `POST /v1/*` include `Access-Control-Allow-Origin: *`. Quack proxy responses are unchanged.

- [ ] **Step 1: Write the failing CORS tests**

```ts
import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
};

function expectCors(res: Response) {
  expect(res.headers.get("access-control-allow-origin")).toBe(
    CORS["access-control-allow-origin"],
  );
  expect(res.headers.get("access-control-allow-methods")).toBe(
    CORS["access-control-allow-methods"],
  );
  expect(res.headers.get("access-control-allow-headers")).toBe(
    CORS["access-control-allow-headers"],
  );
}

describe("ingest CORS", () => {
  test("OPTIONS /v1/track is 204 without a write key when the map is set", async () => {
    await startCollector(
      { COLLECTOR_WRITE_KEYS: "roast:sk_roast" },
      async ({ url }) => {
        const res = await fetch(`${url}/v1/track`, {
          method: "OPTIONS",
          headers: {
            origin: "http://localhost:5173",
            "access-control-request-method": "POST",
            "access-control-request-headers": "authorization, content-type",
          },
        });
        expect(res.status).toBe(204);
        expectCors(res);
      },
    );
  });

  test("GET /health and POST /v1/track with Origin include CORS", async () => {
    await startCollector({}, async ({ url }) => {
      const health = await fetch(`${url}/health`, {
        headers: { origin: "http://localhost:5173" },
      });
      expect(health.status).toBe(200);
      expectCors(health);

      const posted = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: {
          origin: "http://localhost:5173",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          type: "track",
          event: "Signed Up",
          userId: "u1",
        }),
      });
      expect(posted.status).toBe(200);
      expectCors(posted);
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test collector/tests/cors.test.ts`

Expected: FAIL. `OPTIONS /v1/track` is 404 (non-POST) or 401 (write-key map), and `/health` has no CORS headers.

- [ ] **Step 3: Add CORS to collector HTTP**

In `collector/src/http.ts`, add helpers above `startCollectorHttp`:

```ts
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type",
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
```

Inside `Bun.serve({ fetch })`, keep this order: CORS `OPTIONS` first, then `GET /health`, then Quack (no CORS wrap), then the existing POST + write-key + persist path wrapped with `withCors`.

```ts
async fetch(req) {
  const url = new URL(req.url);
  if (isIngestCorsPath(url.pathname) && req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method === "GET" && url.pathname === "/health") {
    return withCors(new Response("ok"), url.pathname);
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
    const resolved = resolveInstance(
      req.headers.get("authorization"),
      cfg.instanceByKey,
      cfg.defaultInstance,
    );
    if (!resolved.ok) {
      return new Response("unauthorized", { status: 401 });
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
}
```

Do not add CORS headers inside `proxyQuack`.

- [ ] **Step 4: Run CORS tests and existing collector HTTP tests**

Run: `bash scripts/with-libstdcxx bun test collector/tests/cors.test.ts collector/tests/events_http.test.ts collector/tests/instance_http.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector/src/http.ts collector/tests/cors.test.ts
git commit -m "$(cat <<'EOF'
Allow browser POST to collector /v1.

EOF
)"
```

---

### Task 2: Replace the stub package

**Files:**
- Create: `packages/analytics/package.json`
- Create: `packages/analytics/src/types.ts`
- Create: `packages/analytics/src/index.ts`
- Create: `packages/analytics/tests/queue.test.ts`
- Modify: `package.json` (workspaces)
- Modify: `deploy/collector.Dockerfile`
- Modify: `deploy/panel.Dockerfile`
- Delete: `packages/client/package.json`
- Delete: `packages/client/src/index.ts`

**Interfaces:**
- Consumes: nothing from Task 1
- Produces: `@slopkit/analytics` exports `LOCAL_COLLECTOR` (`"http://127.0.0.1:7410"`), size caps, and payload types. Workspace and Docker COPY paths use `packages/analytics`.

- [ ] **Step 1: Write the failing constant test**

Create `packages/analytics/tests/queue.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { LOCAL_COLLECTOR } from "../src/index";

describe("LOCAL_COLLECTOR", () => {
  test("is the laptop collector origin", () => {
    expect(LOCAL_COLLECTOR).toBe("http://127.0.0.1:7410");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/queue.test.ts`

Expected: FAIL (package / export missing)

- [ ] **Step 3: Scaffold the package and delete the stub**

`packages/analytics/package.json`:

```json
{
  "name": "@slopkit/analytics",
  "type": "module",
  "exports": {
    ".": "./src/index.ts"
  }
}
```

`packages/analytics/src/types.ts`:

```ts
export const LOCAL_COLLECTOR = "http://127.0.0.1:7410";
export const SINGLE_ITEM_MAX_BYTES = 32_768;
export const EVENT_BATCH_MAX_BYTES = 4_194_304;
export const METRIC_BATCH_MAX_BYTES = 32_768;

export type EventCall = {
  userId?: string;
  anonymousId?: string;
  event?: string;
  properties?: Record<string, unknown>;
  traits?: Record<string, unknown>;
  context?: Record<string, unknown>;
  messageId?: string;
  timestamp?: string;
  [key: string]: unknown;
};

export type MetricOpts = {
  unit?: string;
  attributes?: Record<string, unknown>;
  time?: string;
  type?: string;
  messageId?: string;
};

export type MetricPoint = MetricOpts & {
  name: string;
  value: number;
};

export type AnalyticsOptions = {
  host: string;
  writeKey?: string;
  flushIntervalMs?: number;
  fetchImpl?: typeof fetch;
};
```

`packages/analytics/src/index.ts`:

```ts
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
```

In root `package.json`, set `"workspaces": ["collector", "panel", "packages/analytics"]`.

In `deploy/collector.Dockerfile` and `deploy/panel.Dockerfile`, change

`COPY packages/client/package.json packages/client/`

to

`COPY packages/analytics/package.json packages/analytics/`

Delete `packages/client/package.json` and `packages/client/src/index.ts`.

Run `bun install` from the repo root so `bun.lock` lists `@slopkit/analytics`.

- [ ] **Step 4: Run the constant test**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/queue.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add package.json bun.lock packages/analytics deploy/collector.Dockerfile deploy/panel.Dockerfile
git rm -r packages/client
git commit -m "$(cat <<'EOF'
Replace the private client stub with @slopkit/analytics.

EOF
)"
```

---

### Task 3: Chunk packing

**Files:**
- Create: `packages/analytics/src/chunk.ts`
- Create: `packages/analytics/tests/chunk.test.ts`

**Interfaces:**
- Consumes: `EVENT_BATCH_MAX_BYTES` and `METRIC_BATCH_MAX_BYTES` from `packages/analytics/src/types.ts`
- Produces: `packChunks<T>(items: T[], maxBytes: number, envelope: (batch: T[]) => unknown): T[][]` — greedy groups where `JSON.stringify(envelope(chunk)).length <= maxBytes`

- [ ] **Step 1: Write the failing pack tests**

```ts
import { describe, expect, test } from "bun:test";
import { packChunks } from "../src/chunk";
import { METRIC_BATCH_MAX_BYTES } from "../src/types";

describe("packChunks", () => {
  test("keeps items in one chunk when the envelope fits", () => {
    const items = [{ name: "n", value: 1 }, { name: "n", value: 2 }];
    const chunks = packChunks(items, METRIC_BATCH_MAX_BYTES, (metrics) => ({
      metrics,
    }));
    expect(chunks).toEqual([items]);
  });

  test("splits when the metrics envelope would exceed 32 KiB", () => {
    const items = Array.from({ length: 20 }, (_, i) => ({
      name: "n",
      value: 1,
      messageId: `m${i}`,
      attributes: { pad: "p".repeat(2000) },
    }));
    const chunks = packChunks(items, METRIC_BATCH_MAX_BYTES, (metrics) => ({
      metrics,
    }));
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(JSON.stringify({ metrics: chunk }).length).toBeLessThanOrEqual(
        METRIC_BATCH_MAX_BYTES,
      );
    }
    expect(chunks.flat()).toEqual(items);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/chunk.test.ts`

Expected: FAIL (`packChunks` is not exported)

- [ ] **Step 3: Implement packChunks**

```ts
export function packChunks<T>(
  items: T[],
  maxBytes: number,
  envelope: (batch: T[]) => unknown,
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  for (const item of items) {
    const next = [...current, item];
    if (JSON.stringify(envelope(next)).length <= maxBytes) {
      current = next;
      continue;
    }
    if (current.length > 0) chunks.push(current);
    current = [item];
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
```

- [ ] **Step 4: Run the chunk tests**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/chunk.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/analytics/src/chunk.ts packages/analytics/tests/chunk.test.ts
git commit -m "$(cat <<'EOF'
Pack ingest chunks under the collector body caps.

EOF
)"
```

---

### Task 4: Enqueue, shared flush, and Basic auth

**Files:**
- Create: `packages/analytics/src/auth.ts`
- Modify: `packages/analytics/src/index.ts`
- Modify: `packages/analytics/tests/queue.test.ts`

**Interfaces:**
- Consumes: `packChunks` from `packages/analytics/src/chunk.ts`; types and caps from `packages/analytics/src/types.ts`
- Produces:

```ts
export function authorizationHeader(writeKey?: string): Record<string, string>

/**
 * Create an analytics client.
 *
 * Local daemon: pass `LOCAL_COLLECTOR`. Omit `writeKey` when that collector has no key map.
 * Hosted collector: pass the public `/v1` origin and the instance write key.
 */
export function createAnalytics(opts: AnalyticsOptions): {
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
}
```

`host` is required (TypeScript). Strip trailing `/`. `flushIntervalMs` of `0` in these tests. Event methods set `type`. Missing `messageId` / `timestamp` / `time` are filled on enqueue. `flush()` POSTs events to `{host}/v1/batch` as `{ batch }` and metrics to `{host}/v1/metrics` as `{ metrics }`, in parallel. `Content-Type` is `application/json`.

- [ ] **Step 1: Add failing queue tests** (keep the existing `LOCAL_COLLECTOR` test)

```ts
import { describe, expect, test } from "bun:test";
import { createAnalytics, LOCAL_COLLECTOR } from "../src/index";

describe("LOCAL_COLLECTOR", () => {
  test("is the laptop collector origin", () => {
    expect(LOCAL_COLLECTOR).toBe("http://127.0.0.1:7410");
  });
});

describe("createAnalytics queue", () => {
  test("flush on an empty queue does not fetch", async () => {
    const calls: string[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test/",
      flushIntervalMs: 0,
      fetchImpl: async (input) => {
        calls.push(String(input));
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    await analytics.flush();
    expect(calls).toEqual([]);
    analytics.close();
  });

  test("one flush posts events and metrics and uses btoa for the write key", async () => {
    const posts: { url: string; headers: Headers; body: unknown }[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test/",
      writeKey: "wk",
      flushIntervalMs: 0,
      fetchImpl: async (input, init) => {
        posts.push({
          url: String(input),
          headers: new Headers(init?.headers),
          body: JSON.parse(String(init?.body)),
        });
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({
      event: "Signed Up",
      userId: "u1",
      properties: { plan: "pro" },
    });
    analytics.events.identify({ userId: "u1", traits: { plan: "pro" } });
    analytics.metrics.record("checkout.latency", 184, {
      unit: "ms",
      attributes: { step: "pay" },
    });
    analytics.metrics.recordMany([{ name: "active.users", value: 3 }]);
    await analytics.flush();
    analytics.close();

    const batch = posts.find((p) => p.url === "http://collector.test/v1/batch");
    const metrics = posts.find((p) => p.url === "http://collector.test/v1/metrics");
    expect(batch).toBeTruthy();
    expect(metrics).toBeTruthy();
    const batchItems = (batch!.body as { batch: { type: string; messageId: string }[] }).batch;
    expect(batchItems).toHaveLength(2);
    expect(batchItems[0]).toMatchObject({
      type: "track",
      event: "Signed Up",
      userId: "u1",
    });
    expect(batchItems[1]).toMatchObject({ type: "identify", userId: "u1" });
    expect(batchItems[0].messageId.length).toBeGreaterThan(0);
    const metricItems = (metrics!.body as { metrics: { name: string; value: number }[] }).metrics;
    expect(metricItems).toHaveLength(2);
    expect(metricItems[0]).toMatchObject({
      name: "checkout.latency",
      value: 184,
      unit: "ms",
    });
    expect(metricItems[1]).toMatchObject({ name: "active.users", value: 3 });
    const expected = `Basic ${btoa("wk:")}`;
    expect(batch!.headers.get("authorization")).toBe(expected);
    expect(metrics!.headers.get("authorization")).toBe(expected);
    expect(batch!.headers.get("content-type")).toBe("application/json");
  });

  test("drops oversized events and non-finite metrics at enqueue", async () => {
    const posts: unknown[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_input, init) => {
        posts.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({
      event: "Huge",
      userId: "u1",
      properties: { pad: "x".repeat(40_000) },
    });
    analytics.metrics.record("bad", Number.NaN);
    analytics.events.track({ event: "Ok", userId: "u1" });
    await analytics.flush();
    analytics.close();
    expect(posts).toHaveLength(1);
    expect((posts[0] as { batch: { event: string }[] }).batch).toEqual([
      expect.objectContaining({ event: "Ok" }),
    ]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/queue.test.ts`

Expected: FAIL (`createAnalytics` is not exported)

- [ ] **Step 3: Implement auth and createAnalytics**

`packages/analytics/src/auth.ts`:

```ts
export function authorizationHeader(writeKey?: string): Record<string, string> {
  if (!writeKey) return {};
  return { authorization: `Basic ${btoa(`${writeKey}:`)}` };
}
```

`packages/analytics/src/index.ts` (full file for this task; timer stays off when `flushIntervalMs` is `0`; `close()` is a no-op until Task 6):

```ts
import { authorizationHeader } from "./auth";
import { packChunks } from "./chunk";
import {
  EVENT_BATCH_MAX_BYTES,
  METRIC_BATCH_MAX_BYTES,
  SINGLE_ITEM_MAX_BYTES,
  type AnalyticsOptions,
  type EventCall,
  type MetricOpts,
  type MetricPoint,
} from "./types";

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

type Kind = "event" | "metric";
type Queued = { kind: Kind; body: Record<string, unknown> };

function trimHost(host: string): string {
  return host.replace(/\/+$/, "");
}

function jsonSize(value: unknown): number {
  return JSON.stringify(value).length;
}

/**
 * Create an analytics client.
 *
 * Local daemon: pass `LOCAL_COLLECTOR`. Omit `writeKey` when that collector has no key map.
 * Hosted collector: pass the public `/v1` origin and the instance write key.
 */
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
    if (jsonSize(next) > SINGLE_ITEM_MAX_BYTES) return;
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
    const res = await fetchImpl(`${host}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    return res;
  }

  async function flush() {
    if (queue.length === 0) return;
    const snapshot = queue;
    queue = [];
    const events = snapshot.filter((i) => i.kind === "event").map((i) => i.body);
    const metrics = snapshot.filter((i) => i.kind === "metric").map((i) => i.body);
    const eventChunks = packChunks(events, EVENT_BATCH_MAX_BYTES, (batch) => ({
      batch,
    }));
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
```

Do not import `Buffer`. Do not import DuckDB.

- [ ] **Step 4: Run the queue tests**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/queue.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/analytics/src/auth.ts packages/analytics/src/index.ts packages/analytics/tests/queue.test.ts
git commit -m "$(cat <<'EOF'
Queue events and metrics and flush them over HTTP.

EOF
)"
```

---

### Task 5: Flush errors and one in-flight flush

**Files:**
- Modify: `packages/analytics/src/index.ts`
- Modify: `packages/analytics/tests/queue.test.ts`

**Interfaces:**
- Consumes: `createAnalytics` from Task 4
- Produces: Per-chunk policy — network / 5xx requeue that chunk and reject; 401 / 4xx drop that chunk and reject; 200 done. Failed chunks are prepended. A second `flush()` waits for the in-flight one, then snapshots what remains. `messageId` on a requeued item is unchanged.

- [ ] **Step 1: Add failing error-policy tests** to `packages/analytics/tests/queue.test.ts`

```ts
describe("createAnalytics flush errors", () => {
  test("503 requeues the same messageId; 400 does not", async () => {
    let metricStatus = 503;
    const metricBodies: { metrics: { messageId: string }[] }[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (input, init) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body));
        if (url.endsWith("/v1/metrics")) {
          metricBodies.push(body);
          return new Response("no", { status: metricStatus });
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({ event: "Ok", userId: "u1", messageId: "evt-1" });
    analytics.metrics.record("x", 1, { messageId: "met-1" });
    await expect(analytics.flush()).rejects.toBeTruthy();
    expect(metricBodies).toHaveLength(1);
    metricStatus = 200;
    await analytics.flush();
    expect(metricBodies).toHaveLength(2);
    expect(metricBodies[1]!.metrics[0]!.messageId).toBe("met-1");
    await analytics.flush();
    expect(metricBodies).toHaveLength(2);
    analytics.close();
  });

  test("401 and 413 do not requeue", async () => {
    const urls: string[] = [];
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (input) => {
        urls.push(String(input));
        const path = String(input);
        if (path.endsWith("/v1/batch")) return new Response("no", { status: 401 });
        return new Response("no", { status: 413 });
      },
    });
    analytics.events.track({ event: "E", userId: "u1" });
    analytics.metrics.record("n", 1);
    await expect(analytics.flush()).rejects.toBeTruthy();
    const after = urls.length;
    await expect(analytics.flush()).resolves.toBeUndefined();
    expect(urls.length).toBe(after);
    analytics.close();
  });

  test("overlapping flush calls do not POST the same snapshot twice", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let batchCalls = 0;
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (input) => {
        if (String(input).endsWith("/v1/batch")) {
          batchCalls++;
          await gate;
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({ event: "E", userId: "u1", messageId: "once" });
    const first = analytics.flush();
    const second = analytics.flush();
    release();
    await Promise.all([first, second]);
    expect(batchCalls).toBe(1);
    analytics.close();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/queue.test.ts`

Expected: FAIL (503 items are not requeued; overlapping flushes double-POST)

- [ ] **Step 3: Apply chunk errors and serialize flush**

Replace the `flush` / `post` section in `packages/analytics/src/index.ts` with:

```ts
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

  function flush(): Promise<void> {
    const run = tail.then(() => flushOnce());
    tail = run.catch(() => {});
    return run;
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
```

Keep `post` from Task 4. `packChunks` now groups `Queued` items so a failed chunk can be requeued whole.

- [ ] **Step 4: Run the queue tests**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/queue.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/analytics/src/index.ts packages/analytics/tests/queue.test.ts
git commit -m "$(cat <<'EOF'
Requeue failed ingest chunks and serialize flush.

EOF
)"
```

---

### Task 6: Timer, close, and page lifecycle

**Files:**
- Create: `packages/analytics/src/lifecycle.ts`
- Create: `packages/analytics/tests/lifecycle.test.ts`
- Modify: `packages/analytics/src/index.ts`
- Modify: `packages/analytics/tests/queue.test.ts`

**Interfaces:**
- Consumes: `createAnalytics` from Task 5
- Produces: `bindPageLifecycle(flushQuiet: () => void): () => void` — in a browser, listens for `pagehide` and `visibilitychange` (hidden) and returns an unsubscribe. `createAnalytics` starts `setInterval(flush, flushIntervalMs)` when `flushIntervalMs > 0`, calls `timer.unref?.()`, and uses `fetch` `keepalive: true` when `typeof document !== "undefined"`. Timer and lifecycle flushes call `flush().catch(() => {})`. `close()` clears the interval and unsubscribes.

- [ ] **Step 1: Write the failing lifecycle tests**

`packages/analytics/tests/lifecycle.test.ts`:

```ts
import { describe, expect, test } from "bun:test";
import { bindPageLifecycle } from "../src/lifecycle";
import { createAnalytics } from "../src/index";

describe("bindPageLifecycle", () => {
  test("flushes on pagehide and hidden visibilitychange", () => {
    const hits: string[] = [];
    const flushQuiet = () => {
      hits.push("flush");
    };
    const listeners = new Map<string, EventListener>();
    const target = {
      visibilityState: "visible" as string,
      addEventListener(type: string, fn: EventListener) {
        listeners.set(type, fn);
      },
      removeEventListener(type: string) {
        listeners.delete(type);
      },
    };
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    globalThis.document = target as unknown as Document;
    globalThis.window = target as unknown as Window;
    const stop = bindPageLifecycle(flushQuiet);
    listeners.get("pagehide")?.(new Event("pagehide"));
    target.visibilityState = "hidden";
    listeners.get("visibilitychange")?.(new Event("visibilitychange"));
    expect(hits).toEqual(["flush", "flush"]);
    stop();
    expect(listeners.size).toBe(0);
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  });
});

describe("createAnalytics timer", () => {
  test("flushIntervalMs > 0 posts without an explicit flush", async () => {
    let resolvePosted!: () => void;
    const posted = new Promise<void>((resolve) => {
      resolvePosted = resolve;
    });
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 20,
      fetchImpl: async () => {
        resolvePosted();
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({ event: "Tick", userId: "u1" });
    await posted;
    analytics.close();
  });
});
```

Add to `packages/analytics/tests/queue.test.ts` inside the write-key test (or a new test): when `document` is defined, the `fetch` init includes `keepalive: true`. Easier as its own test:

```ts
  test("browser flush sets keepalive", async () => {
    const prev = globalThis.document;
    globalThis.document = { addEventListener() {}, removeEventListener() {} } as unknown as Document;
    let keepalive: boolean | undefined;
    const analytics = createAnalytics({
      host: "http://collector.test",
      flushIntervalMs: 0,
      fetchImpl: async (_input, init) => {
        keepalive = Boolean(init?.keepalive);
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      },
    });
    analytics.events.track({ event: "E", userId: "u1" });
    await analytics.flush();
    analytics.close();
    expect(keepalive).toBe(true);
    globalThis.document = prev;
  });
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/lifecycle.test.ts packages/analytics/tests/queue.test.ts`

Expected: FAIL (`bindPageLifecycle` missing; timer does not post)

- [ ] **Step 3: Implement lifecycle and wire the timer**

`packages/analytics/src/lifecycle.ts`:

```ts
export function bindPageLifecycle(flushQuiet: () => void): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return () => {};
  }
  const onHide = () => {
    if (document.visibilityState === "hidden") flushQuiet();
  };
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", flushQuiet);
  return () => {
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", flushQuiet);
  };
}
```

In `createAnalytics`:

```ts
  const flushIntervalMs = opts.flushIntervalMs ?? 1000;
  const keepalive = typeof document !== "undefined";
  const flushQuiet = () => {
    void flush().catch(() => {});
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  if (flushIntervalMs > 0) {
    timer = setInterval(flushQuiet, flushIntervalMs);
    timer.unref?.();
  }
  const unbindPage = bindPageLifecycle(flushQuiet);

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

  function close() {
    if (timer) clearInterval(timer);
    unbindPage();
  }
```

Pass `close` out on the returned object. `flushQuiet` must close over `flush` after `flush` is declared, or assign `flush` to a `let` first. Order: declare `let flush: () => Promise<void>`, define `flushQuiet`, then assign `flush = ...`.

- [ ] **Step 4: Run lifecycle and queue tests**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/lifecycle.test.ts packages/analytics/tests/queue.test.ts`

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/analytics/src/lifecycle.ts packages/analytics/src/index.ts packages/analytics/tests/lifecycle.test.ts packages/analytics/tests/queue.test.ts
git commit -m "$(cat <<'EOF'
Flush on a timer and when the page hides.

EOF
)"
```

---

### Task 7: Live collector integration

**Files:**
- Create: `packages/analytics/tests/live.test.ts`

**Interfaces:**
- Consumes: `createAnalytics` from `packages/analytics/src/index.ts`; `startCollector` from `collector/tests/helpers.ts`
- Produces: A test that POSTs through the real collector HTTP and reads `events` / `metrics` from DuckDB. No mocked `fetch`.

- [ ] **Step 1: Write the failing live test**

```ts
import { describe, expect, test } from "bun:test";
import { startCollector } from "../../collector/tests/helpers";
import { createAnalytics } from "../src/index";

describe("analytics against a collector", () => {
  test("flush writes a track and a metric", async () => {
    await startCollector({}, async ({ url, db }) => {
      const analytics = createAnalytics({ host: url, flushIntervalMs: 0 });
      analytics.events.track({
        event: "Signed Up",
        userId: "u1",
        properties: { plan: "pro" },
      });
      analytics.metrics.record("checkout.latency", 184, {
        unit: "ms",
        attributes: { step: "pay" },
      });
      await analytics.flush();
      analytics.close();

      const events = await db.connection.runAndReadAll(
        `SELECT event, variant_extract(properties, 'plan')::VARCHAR AS plan FROM events`,
      );
      expect(events.getRowObjectsJS()[0]).toMatchObject({
        event: "Signed Up",
        plan: "pro",
      });
      const metrics = await db.connection.runAndReadAll(
        `SELECT name, value FROM metrics`,
      );
      expect(metrics.getRowObjectsJS()[0]).toMatchObject({
        name: "checkout.latency",
        value: 184,
      });
    });
  });
});
```

If this test is written before Task 4–6 exist it will fail on import. After those tasks it should pass once `createAnalytics` talks HTTP correctly. If it already passes, do not skip the run.

- [ ] **Step 2: Run the live test**

Run: `bash scripts/with-libstdcxx bun test packages/analytics/tests/live.test.ts`

Expected: PASS. If it fails, fix `createAnalytics` so events go to `/v1/batch` as `{ batch }` and metrics go to `/v1/metrics` as `{ metrics }` with `userId`/`event`/`name`/`value` on the items. Do not change collector persist.

- [ ] **Step 3: Commit**

```bash
git add packages/analytics/tests/live.test.ts
git commit -m "$(cat <<'EOF'
Cover the SDK against a live collector.

EOF
)"
```

---

### Task 8: Glossary, usage, and roadmap

**Files:**
- Modify: `CONTEXT.md`
- Modify: `USAGE.md`
- Modify: `docs/ROADMAP.md`

**Interfaces:**
- Consumes: `createAnalytics`, `LOCAL_COLLECTOR` from `@slopkit/analytics`
- Produces: Domain word **SDK**. Usage example. Roadmap no longer tells callers that `packages/client` must send a write key.

- [ ] **Step 1: Edit the three docs**

In `CONTEXT.md`, after **Write key**, add:

```md
**SDK**:
The `@slopkit/analytics` library. Apps call `createAnalytics` and POST events and metrics to a collector over HTTP. It is not the panel and it does not speak Quack.
_Avoid_: embeddable client, Quack client, DuckDB writer
```

In `USAGE.md`, after the curl metric example and before `A 200 body is...`, add a TypeScript example that imports `createAnalytics` and `LOCAL_COLLECTOR` from `@slopkit/analytics`, constructs the client with `host: LOCAL_COLLECTOR`, comments that `writeKey` is required when the collector has `COLLECTOR_WRITE_KEYS`, calls `events.track` for `Signed Up` / `u1` / `{ plan: "pro" }`, calls `metrics.record` for `checkout.latency` / `184` / `{ unit: "ms", attributes: { step: "pay" } }`, then `await analytics.flush()` and `analytics.close()`.

In `docs/ROADMAP.md`, replace

`Production ingest now requires a mapped write key. Every `packages/client` caller needs `writeKey` or it 401s.`

with

`Production ingest now requires a mapped write key. Pass `writeKey` to `createAnalytics` on a hosted collector. Omit it for a keyless local collector.`

Do not change `samples/demo/seed.ts`.

- [ ] **Step 2: Run the SDK and CORS tests**

Run: `bash scripts/with-libstdcxx bun test packages/analytics collector/tests/cors.test.ts`

Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add CONTEXT.md USAGE.md docs/ROADMAP.md
git commit -m "$(cat <<'EOF'
Document the analytics SDK.

EOF
)"
```

---
