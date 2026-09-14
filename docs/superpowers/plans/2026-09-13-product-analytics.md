# Product analytics implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a Bun collector that accepts Segment-shaped and OTLP HTTP JSON into DuckDB `VARIANT` tables with trigger-filled relay, plus a Bun panel that ATTACHes over Quack, materializes named SQL to parquet, and serves a git-native MDX explorer.

**Architecture:** The collector is the only writer of `collector.duckdb`. Ingest validates HTTP JSON, persists with `INSERT` (so DuckDB 2.0 `AFTER INSERT` triggers fire), and serves Quack on localhost. The panel never opens that file; it ATTACHes read-only, writes `cache.*` in `panel.duckdb`, COPY/renames parquet, and notifies the browser over SSE. Relay POSTs `relay_outbox` rows to `{upstream}{path}` and does not switch on table or path.

**Tech Stack:** Bun, TypeScript, `@duckdb/node-api` (DuckDB >= 2.0), Quack, Vite, React, `@mdx-js/mdx`, `echarts@6`, `echarts-for-react@3`, `@duckdb/duckdb-wasm`

**Spec:** `docs/superpowers/specs/2026-09-13-product-analytics-design.md`

## Global Constraints

- Both processes are Bun. Do not adopt PostHog, RudderStack, Snowplow, or Evidence as the product.
- Semi-structured columns are DuckDB `VARIANT`, not `JSON`. HTTP APIs stay JSON; ingest casts with `::VARIANT`.
- Collector is the only writer of the collector `.duckdb`. Panel never opens that file.
- Local HTTP bind defaults to `127.0.0.1`. Quack binds localhost. Apps POST JSON only (no Quack, no Appender).
- Do not put `UNIQUE (message_id)` on domain tables. Dedup before insert. Duplicate `messageId` returns 200 and does not append.
- Ingest size limits: 32 KiB single body, 4 MiB batch. 400 validation, 401 bad write key, 413 too large, 503 persist failure (do not notify the panel).
- Default histogram bounds: 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, +Inf. Stored `{ bounds: […, null], counts: […] }` as `VARIANT`. `null` means +Inf.
- A raw metric `value` stores `count=1`, `sum`/`min`/`max`=`value`, and default-bound `buckets`. Do not merge rows or compute quantiles on ingest.
- Outbox rows are created by DuckDB triggers, not by application code. Relay loop has no table/path switch.
- Catalog is one DuckDB `STRUCT` file per name (`*.struct`). Filename stem is the name. Encode `%` first, then `/ \ : * ? " < > |` NUL. Do not lowercase. Do not turn spaces into hyphens. The panel worktree tracks only `data/.gitkeep` under `data/`.
- Panel template in this repo: infer explorer, generic events, generic metrics, empty `catalog/`. No product-named fixtures or pages.
- Client load gate defaults: 32 MiB (`33554432`) or 500000 rows. Backend CTAS is uncapped. No 60s poll.
- v1 persist is `INSERT` on the writer connection so triggers always fire. Do not implement a merge job. Do not ATTACH the browser to collector Quack.

---

## File structure

```
package.json                         workspaces + "test": "bun test"
.gitignore                           *.duckdb, cache/, .env, node_modules
collector/
  package.json
  src/config.ts                      CollectorConfig + loadConfig()
  src/db.ts                          openCollectorDb(), applySchema()
  src/schema.sql                     tables + triggers
  src/ids.ts                         newMessageId(), spanMessageId()
  src/validate.ts                    Segment + size + write key
  src/metrics_fill.ts                fillAggregates()
  src/persist.ts                     insertEvents/Metrics/Spans/Logs
  src/http.ts                        Bun.serve routes
  src/relay.ts                       relayOnce()
  src/quack.ts                       startQuack()
  src/notify.ts                      notifyPanel()
  src/main.ts                        process entry
  tests/helpers.ts                   withTempDb(), startCollector()
  tests/schema.test.ts
  tests/validate.test.ts
  tests/events_http.test.ts
  tests/metrics_fill.test.ts
  tests/metrics_http.test.ts
  tests/otel.test.ts
  tests/triggers.test.ts
  tests/relay.test.ts
  tests/quack.test.ts
  tests/notify.test.ts
packages/client/
  src/index.ts                       createClient().track/identify/page/metrics
  tests/client.test.ts
panel/
  package.json
  src/config.ts
  src/db.ts                          openPanelDb(), attachCollector()
  src/catalog_name.ts                encode/decode stem, viewName()
  src/catalog.ts                     loadCatalog(), applyCatalogViews()
  src/macros.ts                      applyHouseMacros()
  src/queries.ts                     discoverQueries()
  src/cache.ts                       materialize(), writeIndex(), shouldFetch()
  src/sse.ts                         CacheHub
  src/git.ts                         clone/rebase/commit/push helpers
  src/infer.ts                       infer keys + promote
  src/http.ts                        panel Bun.serve
  src/main.ts
  tests/helpers.ts
  tests/catalog_name.test.ts
  tests/catalog.test.ts
  tests/macros.test.ts
  tests/queries.test.ts
  tests/cache.test.ts
  tests/git.test.ts
  tests/infer.test.ts
  tests/http.test.ts
template/
  .gitignore
  data/.gitkeep
  catalog/events/.gitkeep
  catalog/metrics/.gitkeep
  pages/infer.mdx
  pages/events.mdx
  pages/metrics.mdx
  queries/events_counts.sql
  queries/metrics_values.sql
  components/Chart.tsx
  components/Kpi.tsx
```

Shared TypeScript types live next to the functions that produce them. Do not add a `packages/types` workspace in v1.

---

### Task 1: Workspace, DuckDB 2.0, schema with VARIANT

**Files:**
- Create: `package.json`
- Create: `.gitignore`
- Create: `collector/package.json`
- Create: `collector/src/schema.sql`
- Create: `collector/src/db.ts`
- Create: `collector/tests/helpers.ts`
- Create: `collector/tests/schema.test.ts`

**Interfaces:**
- Consumes: nothing
- Produces: `openCollectorDb(path: string): Promise<CollectorDb>` where `CollectorDb` is `{ instance, connection, close(): Promise<void> }`. `applySchema(connection)` runs `schema.sql`. After apply, tables `events`, `metrics`, `otel_spans`, `otel_logs`, `relay_outbox`, `collector_config` exist. Semi-structured columns are `VARIANT`.

- [ ] **Step 1: Write the failing schema test**

```ts
// collector/tests/schema.test.ts
import { describe, expect, test } from "bun:test";
import { withTempDb } from "./helpers";

describe("collector schema", () => {
  test("semi-structured columns are VARIANT", async () => {
    await withTempDb(async (db) => {
      const cols = await db.connection.runAndReadAll(`
        SELECT table_name, column_name, data_type
        FROM information_schema.columns
        WHERE table_name IN ('events', 'metrics', 'otel_spans', 'otel_logs', 'relay_outbox')
          AND column_name IN ('properties', 'traits', 'context', 'attributes', 'buckets', 'body', 'payload')
        ORDER BY table_name, column_name
      `);
      const rows = cols.getRowObjectsJS() as Array<{
        table_name: string;
        column_name: string;
        data_type: string;
      }>;
      expect(rows.length).toBe(7);
      for (const row of rows) {
        expect(row.data_type.toUpperCase()).toBe("VARIANT");
      }
    });
  });

  test("pragma version is duckdb 2 or newer", async () => {
    await withTempDb(async (db) => {
      const r = await db.connection.runAndReadAll(`PRAGMA version`);
      const v = String((r.getRowObjectsJS()[0] as { library_version: string }).library_version);
      const major = Number(v.split(".")[0]);
      expect(major).toBeGreaterThanOrEqual(2);
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test collector/tests/schema.test.ts`
Expected: FAIL because `withTempDb` / `openCollectorDb` is not defined.

- [ ] **Step 3: Add workspace files and schema**

Root `package.json`:

```json
{
  "name": "product-analytics",
  "private": true,
  "workspaces": ["collector", "panel", "packages/client"],
  "scripts": { "test": "bun test" }
}
```

`.gitignore`: `node_modules/`, `*.duckdb`, `*.duckdb.wal`, `.env`, `panel-data/`, `cache/`.

`collector/package.json` depends on `@duckdb/node-api` at a release that embeds DuckDB >= 2.0.0. Confirm with `PRAGMA version` in the test. If npm only has 1.5, stop and do not implement on 1.5 (triggers do not exist).

`collector/src/schema.sql` (exact tables):

```sql
CREATE TABLE IF NOT EXISTS collector_config (
  opt_out BOOLEAN NOT NULL
);
INSERT INTO collector_config SELECT false
WHERE NOT EXISTS (SELECT 1 FROM collector_config);

CREATE TABLE IF NOT EXISTS events (
  message_id VARCHAR,
  type VARCHAR,
  event VARCHAR,
  user_id VARCHAR,
  anonymous_id VARCHAR,
  timestamp TIMESTAMP,
  received_at TIMESTAMP,
  properties VARIANT,
  traits VARIANT,
  context VARIANT
);

CREATE TABLE IF NOT EXISTS metrics (
  message_id VARCHAR,
  name VARCHAR,
  type VARCHAR,
  unit VARCHAR,
  attributes VARIANT,
  time TIMESTAMP,
  received_at TIMESTAMP,
  value DOUBLE,
  count BIGINT,
  sum DOUBLE,
  min DOUBLE,
  max DOUBLE,
  buckets VARIANT
);

CREATE TABLE IF NOT EXISTS otel_spans (
  message_id VARCHAR,
  trace_id VARCHAR,
  span_id VARCHAR,
  start_time TIMESTAMP,
  end_time TIMESTAMP,
  received_at TIMESTAMP,
  payload VARIANT
);

CREATE TABLE IF NOT EXISTS otel_logs (
  message_id VARCHAR,
  time TIMESTAMP,
  received_at TIMESTAMP,
  payload VARIANT
);

CREATE TABLE IF NOT EXISTS relay_outbox (
  message_id VARCHAR,
  path VARCHAR,
  body VARIANT,
  relay_state VARCHAR,
  received_at TIMESTAMP
);
```

Do not create triggers in this task. Do not add `UNIQUE` on `message_id`.

`collector/src/db.ts`:

```ts
import { DuckDBInstance } from "@duckdb/node-api";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export type CollectorDb = {
  instance: DuckDBInstance;
  connection: Awaited<ReturnType<DuckDBInstance["connect"]>>;
  close(): Promise<void>;
};

export async function openCollectorDb(path: string): Promise<CollectorDb> {
  const instance = await DuckDBInstance.create(path);
  const connection = await instance.connect();
  await applySchema(connection);
  return {
    instance,
    connection,
    async close() {
      connection.closeSync();
    },
  };
}

export async function applySchema(connection: CollectorDb["connection"]) {
  const sql = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "schema.sql"),
    "utf8",
  );
  await connection.run(sql);
}
```

`collector/tests/helpers.ts`:

```ts
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCollectorDb, type CollectorDb } from "../src/db";

export async function withTempDb(fn: (db: CollectorDb) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "pa-col-"));
  const db = await openCollectorDb(join(dir, "collector.duckdb"));
  try {
    await fn(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}
```

- [ ] **Step 4: Run tests and make sure they pass**

Run: `bun test collector/tests/schema.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add package.json .gitignore collector
git commit -m "$(cat <<'EOF'
Add collector DuckDB schema with VARIANT columns.

EOF
)"
```

---

### Task 2: Segment validation, persist, HTTP

**Files:**
- Create: `collector/src/config.ts`
- Create: `collector/src/ids.ts`
- Create: `collector/src/validate.ts`
- Create: `collector/src/persist.ts`
- Create: `collector/src/http.ts`
- Create: `collector/tests/validate.test.ts`
- Create: `collector/tests/events_http.test.ts`
- Modify: `collector/tests/helpers.ts` (add `startCollector`)

**Interfaces:**
- Consumes: `openCollectorDb`, schema from Task 1
- Produces:
  - `loadConfig(env: Record<string, string | undefined>): CollectorConfig`
  - `newMessageId(): string` (UUID)
  - `validateWriteKey(req, cfg): 'ok' | 'unauthorized'`
  - `validateBodySize(bytes, route): 'ok' | 'too_large'` (`/v1/batch` limit 4 MiB = `4194304`, others 32 KiB = `32768`)
  - `parseEvent(body: unknown, now: Date): { ok: true; row: EventRow } | { ok: false; status: 400; error: string }`
  - `insertEvents(db, rows: EventRow[]): Promise<{ inserted: number; duplicates: number }>`
  - `startCollectorHttp(cfg, db): { url: string; stop(): Promise<void> }`
  - `EventRow`: `{ message_id: string; type: string; event: string | null; user_id: string | null; anonymous_id: string | null; timestamp: Date; received_at: Date; properties: unknown; traits: unknown; context: unknown }`
  - `CollectorConfig`: `{ duckdbPath: string; httpHost: string; httpPort: number; writeKey: string | null; quackToken: string; upstreamUrl: string; upstreamWriteKey: string; optOut: boolean; relayIntervalMs: number; histogramBounds: number[]; panelNotifyUrl: string; flushIntervalMs: number }`
  - Defaults: `httpHost='127.0.0.1'`, `httpPort=7410`, `histogramBounds=[5,10,25,50,100,250,500,1000,2500,5000,10000]`, `relayIntervalMs=2000`, `flushIntervalMs=1000`, empty strings for optional URLs.

- [ ] **Step 1: Write failing validation and HTTP tests**

```ts
// collector/tests/validate.test.ts
import { describe, expect, test } from "bun:test";
import { parseEvent, validateBodySize } from "../src/validate";

describe("parseEvent", () => {
  const now = new Date("2026-09-13T20:00:00.000Z");

  test("requires userId or anonymousId", () => {
    const r = parseEvent({ type: "track", event: "Signed Up" }, now);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(400);
  });

  test("track requires event", () => {
    const r = parseEvent({ type: "track", userId: "u1" }, now);
    expect(r.ok).toBe(false);
  });

  test("assigns messageId and received_at", () => {
    const r = parseEvent({ type: "track", event: "Signed Up", userId: "u1" }, now);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.row.message_id.length).toBeGreaterThan(0);
      expect(r.row.received_at).toEqual(now);
      expect(r.row.event).toBe("Signed Up");
    }
  });

  test("rejects unknown type", () => {
    const r = parseEvent({ type: "explode", userId: "u1" }, now);
    expect(r.ok).toBe(false);
  });

  test("batch limit is 4 MiB, others 32 KiB", () => {
    expect(validateBodySize(32768, "/v1/track")).toBe("ok");
    expect(validateBodySize(32769, "/v1/track")).toBe("too_large");
    expect(validateBodySize(4194304, "/v1/batch")).toBe("ok");
    expect(validateBodySize(4194305, "/v1/batch")).toBe("too_large");
  });
});
```

```ts
// collector/tests/events_http.test.ts
import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers";

describe("segment http", () => {
  test("track persists VARIANT properties and dedups messageId", async () => {
    await startCollector({}, async ({ url, db }) => {
      const body = {
        type: "track",
        event: "Signed Up",
        userId: "u1",
        messageId: "m-1",
        properties: { plan: "pro" },
      };
      const a = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const b = await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(a.status).toBe(200);
      expect(b.status).toBe(200);
      const q = await db.connection.runAndReadAll(`
        SELECT message_id, event, variant_extract(properties, 'plan')::VARCHAR AS plan,
               typeof(properties) AS ptype
        FROM events
      `);
      const rows = q.getRowObjectsJS();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ message_id: "m-1", event: "Signed Up", plan: "pro" });
      expect(String((rows[0] as { ptype: string }).ptype).toUpperCase()).toBe("VARIANT");
    });
  });

  test("identify / page / screen / group / alias persist", async () => {
    await startCollector({}, async ({ url, db }) => {
      for (const [path, body] of [
        ["/v1/identify", { type: "identify", userId: "u1", traits: { plan: "pro" } }],
        ["/v1/page", { type: "page", anonymousId: "a1", properties: { path: "/" } }],
        ["/v1/screen", { type: "screen", anonymousId: "a1", properties: { name: "Home" } }],
        ["/v1/group", { type: "group", userId: "u1", traits: { name: "Acme" } }],
        ["/v1/alias", { type: "alias", userId: "u1", traits: {} }],
      ] as const) {
        const res = await fetch(`${url}${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        expect(res.status).toBe(200);
      }
      const q = await db.connection.runAndReadAll(`SELECT type FROM events ORDER BY type`);
      expect(q.getRowObjectsJS().map((r) => (r as { type: string }).type)).toEqual([
        "alias",
        "group",
        "identify",
        "page",
        "screen",
      ]);
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test collector/tests/validate.test.ts collector/tests/events_http.test.ts`
Expected: FAIL, modules missing.

- [ ] **Step 3: Implement validation, INSERT persist, HTTP**

`parseEvent` accepted types: `track`, `identify`, `page`, `screen`, `group`, `alias`. Require `userId` or `anonymousId`. `track` requires `event`. Keep caller `messageId` or assign `newMessageId()`. Timestamp: parse caller `timestamp` or use `now`. Store `properties`/`traits`/`context` as objects (or `{}`).

`insertEvents` for each row:

```sql
SELECT 1 FROM events WHERE message_id = ?
```

If found, count as duplicate and skip. Else:

```sql
INSERT INTO events
  (message_id, type, event, user_id, anonymous_id, timestamp, received_at, properties, traits, context)
VALUES
  (?, ?, ?, ?, ?, ?, ?, ?::JSON::VARIANT, ?::JSON::VARIANT, ?::JSON::VARIANT)
```

Bind the three objects with `JSON.stringify`. Do not use the Appender.

`/v1/batch` reads `{ batch: [...] }`, validates the raw body against 4 MiB, parses each element, inserts all new rows in one `INSERT ... VALUES (...), (...)` (still skip dups). `/v1/track` and friends: if `type` is missing, set it from the route (`track` for `/v1/track`).

Write key: if `cfg.writeKey` is set, require `Authorization: Basic ` + base64(`${writeKey}:`). Missing/wrong → 401. Localhost default `writeKey` is `null` (no check).

`startCollectorHttp` uses `Bun.serve({ hostname: cfg.httpHost, port: cfg.httpPort || 0, fetch })`. Tests pass `httpPort: 0`. Persist errors → 503.

`startCollector` in helpers: `withTempDb` + `loadConfig` overrides + `startCollectorHttp`.

- [ ] **Step 4: Run tests and make sure they pass**

Run: `bun test collector/tests/validate.test.ts collector/tests/events_http.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector
git commit -m "$(cat <<'EOF'
Accept Segment-shaped events over HTTP into events.

EOF
)"
```

---

### Task 3: Metrics fill and `/v1/metrics` thin JSON

**Files:**
- Create: `collector/src/metrics_fill.ts`
- Create: `collector/tests/metrics_fill.test.ts`
- Create: `collector/tests/metrics_http.test.ts`
- Modify: `collector/src/persist.ts`
- Modify: `collector/src/http.ts`
- Modify: `collector/src/validate.ts`

**Interfaces:**
- Consumes: `CollectorDb`, `CollectorConfig.histogramBounds`, HTTP server from Task 2
- Produces:
  - `DEFAULT_HISTOGRAM_BOUNDS: number[]` = `[5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000]`
  - `fillAggregates(input, bounds): MetricAggregates`
  - `parseThinMetrics(body, now, bounds): { ok: true; rows: MetricRow[] } | { ok: false; status: 400 | 413; error: string }`
  - `insertMetrics(db, rows): Promise<{ inserted: number; duplicates: number }>`
  - `MetricRow`: `{ message_id: string; name: string; type: string | null; unit: string | null; attributes: unknown; time: Date; received_at: Date; value: number; count: bigint; sum: number; min: number; max: number; buckets: { bounds: Array<number | null>; counts: number[] } }`
  - Bucket rule: left-open, right-closed except the first bound, which also catches `value <= first`. Last stored bound is `null` (+Inf). Index `i` for bound `b` in `bounds` (finite) holds `prev < value <= b` with `prev = -Inf` for `i = 0`. Values above the last finite bound go in the +Inf bucket.

- [ ] **Step 1: Write failing fill and HTTP tests**

```ts
// collector/tests/metrics_fill.test.ts
import { describe, expect, test } from "bun:test";
import { DEFAULT_HISTOGRAM_BOUNDS, fillAggregates } from "../src/metrics_fill";

describe("fillAggregates", () => {
  test("raw value becomes a one-observation aggregate", () => {
    const a = fillAggregates({ value: 184 }, DEFAULT_HISTOGRAM_BOUNDS);
    expect(a.count).toBe(1n);
    expect(a.sum).toBe(184);
    expect(a.min).toBe(184);
    expect(a.max).toBe(184);
    expect(a.buckets.bounds).toEqual([...DEFAULT_HISTOGRAM_BOUNDS, null]);
    expect(a.buckets.counts.reduce((x, y) => x + y, 0)).toBe(1);
    expect(a.buckets.counts[DEFAULT_HISTOGRAM_BOUNDS.indexOf(250)]).toBe(1);
  });

  test("first bucket includes value at or below 5", () => {
    const a = fillAggregates({ value: 5 }, DEFAULT_HISTOGRAM_BOUNDS);
    expect(a.buckets.counts[0]).toBe(1);
  });

  test("keeps caller aggregates and fills only missing fields", () => {
    const a = fillAggregates(
      { value: 10, count: 3, sum: 30 },
      DEFAULT_HISTOGRAM_BOUNDS,
    );
    expect(a.count).toBe(3n);
    expect(a.sum).toBe(30);
    expect(a.min).toBe(10);
    expect(a.max).toBe(10);
    expect(a.buckets.counts.reduce((x, y) => x + y, 0)).toBe(1);
  });
});
```

```ts
// collector/tests/metrics_http.test.ts
import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers";

describe("thin metrics http", () => {
  test("persists opaque name and VARIANT attributes", async () => {
    await startCollector({}, async ({ url, db }) => {
      const res = await fetch(`${url}/v1/metrics`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          metrics: [
            {
              name: "checkout.latency",
              unit: "ms",
              attributes: { step: "pay" },
              value: 184,
              time: "2026-09-13T19:00:00.000Z",
              messageId: "met-1",
            },
          ],
        }),
      });
      expect(res.status).toBe(200);
      const q = await db.connection.runAndReadAll(`
        SELECT name, value, count, typeof(attributes) AS at, typeof(buckets) AS bt,
               variant_extract(attributes, 'step')::VARCHAR AS step
        FROM metrics
      `);
      const row = q.getRowObjectsJS()[0] as Record<string, unknown>;
      expect(row.name).toBe("checkout.latency");
      expect(row.value).toBe(184);
      expect(Number(row.count)).toBe(1);
      expect(row.step).toBe("pay");
      expect(String(row.at).toUpperCase()).toBe("VARIANT");
      expect(String(row.bt).toUpperCase()).toBe("VARIANT");
    });
  });

  test("rejects missing name or value", async () => {
    await startCollector({}, async ({ url }) => {
      const res = await fetch(`${url}/v1/metrics`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ metrics: [{ name: "x" }] }),
      });
      expect(res.status).toBe(400);
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test collector/tests/metrics_fill.test.ts collector/tests/metrics_http.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement fill, insertMetrics, `/v1/metrics`**

If the body has `resourceMetrics`, leave it for Task 4 (return 400 from thin parser only when neither `metrics` array nor OTLP shape is present). In this task, thin JSON is `{ metrics: MetricPoint[] }`. Required: `name`, `value` (finite number). Optional: `type`, `unit`, `attributes`, `time`, `count`, `sum`, `min`, `max`, `buckets`, `messageId`. Do not validate `type` against an allowlist.

`insertMetrics` dedups on `message_id` against `metrics`, then:

```sql
INSERT INTO metrics
  (message_id, name, type, unit, attributes, time, received_at, value, count, sum, min, max, buckets)
VALUES
  (?, ?, ?, ?, ?::JSON::VARIANT, ?, ?, ?, ?, ?, ?, ?, ?::JSON::VARIANT)
```

`count`/`sum`/`min`/`max`/`buckets` are never null after accept.

- [ ] **Step 4: Run tests and make sure they pass**

Run: `bun test collector/tests/metrics_fill.test.ts collector/tests/metrics_http.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector
git commit -m "$(cat <<'EOF'
Store thin metrics as one-observation aggregates.

EOF
)"
```

---

### Task 4: OTLP traces, logs, and OTLP metrics

**Files:**
- Create: `collector/src/otel.ts`
- Create: `collector/tests/otel.test.ts`
- Modify: `collector/src/persist.ts`
- Modify: `collector/src/http.ts`
- Modify: `collector/src/ids.ts`

**Interfaces:**
- Consumes: `insertMetrics`, `fillAggregates`, HTTP server
- Produces:
  - `spanMessageId(traceId: string, spanId: string): string` = `${traceId}\u001f${spanId}`
  - `parseOtlpTraces(body, now): { ok: true; rows: SpanRow[] } | { ok: false; status: 400 }`
  - `parseOtlpLogs(body, now): { ok: true; rows: LogRow[] } | { ok: false; status: 400 }`
  - `parseOtlpMetrics(body, now, bounds): { ok: true; rows: MetricRow[] } | { ok: false; status: 400 }`
  - `insertSpans(db, rows)`, `insertLogs(db, rows)`
  - `SpanRow`: `{ message_id: string; trace_id: string; span_id: string; start_time: Date; end_time: Date | null; received_at: Date; payload: unknown }`
  - `LogRow`: `{ message_id: string; time: Date; received_at: Date; payload: unknown }`
  - OTLP number points (gauge, sum): map to `value`, then `fillAggregates`. Histogram/summary: `value` is `sum` if present else an explicit `value`; persist caller buckets if present, else default fill. No rename, no allowlist.

- [ ] **Step 1: Write the failing OTLP test**

```ts
// collector/tests/otel.test.ts
import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers";
import { spanMessageId } from "../src/ids";

describe("otlp http json", () => {
  test("stores span payload as VARIANT and derives message_id", async () => {
    await startCollector({}, async ({ url, db }) => {
      const span = {
        traceId: "aaa",
        spanId: "bbb",
        startTimeUnixNano: "1690000000000000000",
        endTimeUnixNano: "1690000001000000000",
        name: "work",
      };
      const res = await fetch(`${url}/v1/traces`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resourceSpans: [{ scopeSpans: [{ spans: [span] }] }],
        }),
      });
      expect(res.status).toBe(200);
      const q = await db.connection.runAndReadAll(`
        SELECT message_id, trace_id, span_id, typeof(payload) AS pt
        FROM otel_spans
      `);
      const row = q.getRowObjectsJS()[0] as Record<string, string>;
      expect(row.message_id).toBe(spanMessageId("aaa", "bbb"));
      expect(row.trace_id).toBe("aaa");
      expect(String(row.pt).toUpperCase()).toBe("VARIANT");
    });
  });

  test("otlp log persists payload VARIANT", async () => {
    await startCollector({}, async ({ url, db }) => {
      const res = await fetch(`${url}/v1/logs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resourceLogs: [{
            scopeLogs: [{
              logRecords: [{ timeUnixNano: "1690000000000000000", body: { stringValue: "hi" } }],
            }],
          }],
        }),
      });
      expect(res.status).toBe(200);
      const q = await db.connection.runAndReadAll(`SELECT typeof(payload) AS pt FROM otel_logs`);
      expect(String((q.getRowObjectsJS()[0] as { pt: string }).pt).toUpperCase()).toBe("VARIANT");
    });
  });

  test("otlp gauge maps into metrics without renaming", async () => {
    await startCollector({}, async ({ url, db }) => {
      const res = await fetch(`${url}/v1/metrics`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          resourceMetrics: [{
            scopeMetrics: [{
              metrics: [{
                name: "queue.depth",
                gauge: { dataPoints: [{ asDouble: 3, timeUnixNano: "1690000000000000000" }] },
              }],
            }],
          }],
        }),
      });
      expect(res.status).toBe(200);
      const q = await db.connection.runAndReadAll(`SELECT name, value FROM metrics`);
      expect(q.getRowObjectsJS()[0]).toMatchObject({ name: "queue.depth", value: 3 });
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test collector/tests/otel.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement OTLP JSON mapping**

Walk `resourceSpans` / `resourceLogs` / `resourceMetrics`. Store the original span/log object in `payload` via `?::JSON::VARIANT`. Convert `*UnixNano` strings to timestamps (`Number(n) / 1e6` milliseconds). Missing log `messageId` → `newMessageId()`. `/v1/metrics` tries OTLP first when `resourceMetrics` is present, else thin JSON from Task 3.

- [ ] **Step 4: Run tests and make sure they pass**

Run: `bun test collector/tests/otel.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector
git commit -m "$(cat <<'EOF'
Ingest OTLP JSON traces, logs, and metrics.

EOF
)"
```

---

### Task 5: Outbox triggers and opt-out

**Files:**
- Modify: `collector/src/schema.sql`
- Create: `collector/tests/triggers.test.ts`
- Modify: `collector/src/db.ts` (optional: `setOptOut(connection, value)`)
- Modify: `collector/src/main.ts` is not required yet; `openCollectorDb` must apply `UPDATE collector_config SET opt_out = ?` from config when the process later starts. Add `applyOptOut(connection, optOut: boolean)` now.

**Interfaces:**
- Consumes: domain `INSERT` from Tasks 2–4
- Produces: four `AFTER INSERT` triggers. Application persist functions must not write `relay_outbox`. Paths: events → `/v1/batch`, metrics → `/v1/metrics`, spans → `/v1/traces`, logs → `/v1/logs`. `relay_state` is `skipped` if `collector_config.opt_out`, else `pending`. `body` is `VARIANT`.

- [ ] **Step 1: Write the failing trigger tests**

```ts
// collector/tests/triggers.test.ts
import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers";
import { applyOptOut } from "../src/db";

describe("relay_outbox triggers", () => {
  test("event insert creates a pending /v1/batch row without app outbox writes", async () => {
    await startCollector({}, async ({ url, db }) => {
      await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "track",
          event: "Signed Up",
          userId: "u1",
          messageId: "m-out",
        }),
      });
      const q = await db.connection.runAndReadAll(`
        SELECT message_id, path, relay_state, typeof(body) AS bt
        FROM relay_outbox
      `);
      const rows = q.getRowObjectsJS();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        message_id: "m-out",
        path: "/v1/batch",
        relay_state: "pending",
      });
      expect(String((rows[0] as { bt: string }).bt).toUpperCase()).toBe("VARIANT");
    });
  });

  test("opt-out marks new outbox rows skipped", async () => {
    await startCollector({ COLLECTOR_OPT_OUT: "1" }, async ({ url, db }) => {
      await applyOptOut(db.connection, true);
      await fetch(`${url}/v1/metrics`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          metrics: [{ name: "n", value: 1, messageId: "m-skip" }],
        }),
      });
      const q = await db.connection.runAndReadAll(
        `SELECT path, relay_state FROM relay_outbox WHERE message_id = 'm-skip'`,
      );
      expect(q.getRowObjectsJS()[0]).toMatchObject({
        path: "/v1/metrics",
        relay_state: "skipped",
      });
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test collector/tests/triggers.test.ts`
Expected: FAIL, `relay_outbox` empty.

- [ ] **Step 3: Add triggers to schema.sql**

```sql
CREATE TRIGGER IF NOT EXISTS events_relay_outbox
AFTER INSERT ON events
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT
INSERT INTO relay_outbox (message_id, path, body, relay_state, received_at)
SELECT
  message_id,
  '/v1/batch',
  {
    'batch': [struct_pack(
      type := type,
      event := event,
      userId := user_id,
      anonymousId := anonymous_id,
      messageId := message_id,
      timestamp := timestamp,
      properties := properties,
      traits := traits,
      context := context
    )]
  }::VARIANT,
  CASE WHEN (SELECT opt_out FROM collector_config LIMIT 1) THEN 'skipped' ELSE 'pending' END,
  received_at
FROM new_rows;

CREATE TRIGGER IF NOT EXISTS metrics_relay_outbox
AFTER INSERT ON metrics
REFERENCING NEW TABLE AS new_rows
FOR EACH STATEMENT
INSERT INTO relay_outbox (message_id, path, body, relay_state, received_at)
SELECT
  message_id,
  '/v1/metrics',
  {
    'metrics': [struct_pack(
      name := name,
      type := type,
      unit := unit,
      attributes := attributes,
      value := value,
      time := time,
      messageId := message_id,
      count := count,
      sum := sum,
      min := min,
      max := max,
      buckets := buckets
    )]
  }::VARIANT,
  CASE WHEN (SELECT opt_out FROM collector_config LIMIT 1) THEN 'skipped' ELSE 'pending' END,
  received_at
FROM new_rows;
```

Add matching triggers for `otel_spans` → `path '/v1/traces'`, `body` `{ 'resourceSpans': [payload] }::VARIANT` (or wrap `payload` as VARIANT object `{ 'payload': payload }::VARIANT` if the OTLP envelope reconstruct is awkward). Prefer reconstructing a legal OTLP JSON object from `payload` if one span/log object was stored: `{ 'resourceSpans': [ { 'scopeSpans': [ { 'spans': [ payload ] } ] } ] }::VARIANT`. Logs: `/v1/logs` with `resourceLogs`. If `CREATE TRIGGER` syntax on the installed DuckDB needs `BEGIN ... END` or a different struct constructor, adjust the SQL until the tests pass; do not move outbox writes into TypeScript.

`applyOptOut`: `UPDATE collector_config SET opt_out = ?`.

- [ ] **Step 4: Run tests and make sure they pass**

Run: `bun test collector/tests/triggers.test.ts collector/tests/events_http.test.ts collector/tests/metrics_http.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector
git commit -m "$(cat <<'EOF'
Fill relay_outbox from AFTER INSERT triggers.

EOF
)"
```

---

### Task 6: Relay loop

**Files:**
- Create: `collector/src/relay.ts`
- Create: `collector/tests/relay.test.ts`

**Interfaces:**
- Consumes: `relay_outbox`, `CollectorConfig.upstreamUrl`, `upstreamWriteKey`, `optOut`
- Produces: `relayOnce(args: { connection; upstreamUrl: string; writeKey: string; optOut: boolean; fetchImpl?: typeof fetch }): Promise<{ posted: number }>`
  - If `optOut` or `upstreamUrl === ''`, return `{ posted: 0 }` and do not POST.
  - `SELECT message_id, path, body FROM relay_outbox WHERE relay_state = 'pending'`.
  - For each row: `POST ${upstreamUrl}${path}` with `Content-Type: application/json`, body `JSON.stringify` of the VARIANT (read body as JSON via `body::JSON` or `json(body)`), `Authorization: Basic` write key if set.
  - Success (2xx, including upstream 200 on duplicate): `UPDATE relay_outbox SET relay_state = 'sent' WHERE message_id = ?`.
  - Failure: leave `pending`. Do not inspect `path` or `body` for control flow.

- [ ] **Step 1: Write the failing relay tests**

```ts
// collector/tests/relay.test.ts
import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers";
import { relayOnce } from "../src/relay";

describe("relayOnce", () => {
  test("posts pending rows to upstream+path and marks sent", async () => {
    const posts: Array<{ url: string; body: string }> = [];
    await startCollector({}, async ({ url, db }) => {
      await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "track",
          event: "Signed Up",
          userId: "u1",
          messageId: "rel-1",
        }),
      });
      const posted = await relayOnce({
        connection: db.connection,
        upstreamUrl: "http://upstream.example",
        writeKey: "wk",
        optOut: false,
        fetchImpl: async (input, init) => {
          posts.push({ url: String(input), body: String(init?.body) });
          return new Response(null, { status: 200 });
        },
      });
      expect(posted.posted).toBe(1);
      expect(posts[0].url).toBe("http://upstream.example/v1/batch");
      expect(posts[0].body).toContain("Signed Up");
      const q = await db.connection.runAndReadAll(
        `SELECT relay_state FROM relay_outbox WHERE message_id = 'rel-1'`,
      );
      expect((q.getRowObjectsJS()[0] as { relay_state: string }).relay_state).toBe("sent");
    });
  });

  test("empty upstream or opt-out does not POST", async () => {
    let calls = 0;
    await startCollector({}, async ({ url, db }) => {
      await fetch(`${url}/v1/track`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: "track",
          event: "Signed Up",
          userId: "u1",
          messageId: "rel-2",
        }),
      });
      await relayOnce({
        connection: db.connection,
        upstreamUrl: "",
        writeKey: "",
        optOut: false,
        fetchImpl: async () => {
          calls++;
          return new Response(null, { status: 200 });
        },
      });
      await relayOnce({
        connection: db.connection,
        upstreamUrl: "http://upstream.example",
        writeKey: "",
        optOut: true,
        fetchImpl: async () => {
          calls++;
          return new Response(null, { status: 200 });
        },
      });
      expect(calls).toBe(0);
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test collector/tests/relay.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `relayOnce`**

No `switch (path)`. No imports of event/metric types. Retry/backoff lives in `main` later (`setInterval` + `relayOnce`); this function is one pass.

- [ ] **Step 4: Run tests and make sure they pass**

Run: `bun test collector/tests/relay.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add collector
git commit -m "$(cat <<'EOF'
Relay pending outbox rows to upstream paths.

EOF
)"
```

---

### Task 7: Quack, flush notify, collector process

**Files:**
- Create: `collector/src/quack.ts`
- Create: `collector/src/notify.ts`
- Create: `collector/src/main.ts`
- Create: `collector/tests/quack.test.ts`
- Create: `collector/tests/notify.test.ts`
- Modify: `collector/src/http.ts` (call notify after successful persist)
- Modify: `collector/src/config.ts` if env names are missing

**Interfaces:**
- Consumes: writer connection, `panelNotifyUrl`, `quackToken`
- Produces:
  - `startQuack(connection, token: string): Promise<void>` runs `CALL quack_serve('quack:localhost', token := ?)` (or the 2.0 equivalent). Vendor/load the `quack` extension so runtime does not `INSTALL` from the network in tests if a local extension is already present; `LOAD quack` is allowed.
  - `notifyPanel(url: string, fetchImpl?: typeof fetch): Promise<void>` POSTs `${url}` (default path `/internal/notify`). Empty url → no-op.
  - After every successful HTTP persist that inserted at least one row, call `notifyPanel`. On persist throw, respond 503 and do not notify.
  - `main()`: `loadConfig(process.env)`, `openCollectorDb`, `applyOptOut`, `startQuack`, `startCollectorHttp`, interval `relayOnce`.
  - Env: `COLLECTOR_DUCKDB_PATH`, `COLLECTOR_HTTP_HOST`, `COLLECTOR_HTTP_PORT`, `COLLECTOR_WRITE_KEY`, `COLLECTOR_QUACK_TOKEN`, `COLLECTOR_UPSTREAM_URL`, `COLLECTOR_UPSTREAM_WRITE_KEY`, `COLLECTOR_OPT_OUT`, `COLLECTOR_RELAY_INTERVAL_MS`, `COLLECTOR_PANEL_NOTIFY_URL`, `COLLECTOR_FLUSH_INTERVAL_MS`.

- [ ] **Step 1: Write failing notify and Quack tests**

```ts
// collector/tests/notify.test.ts
import { describe, expect, test } from "bun:test";
import { startCollector } from "./helpers";

describe("flush notify", () => {
  test("POSTs the panel after a successful insert", async () => {
    const hits: string[] = [];
    const panel = Bun.serve({
      port: 0,
      fetch(req) {
        hits.push(new URL(req.url).pathname);
        return new Response(null, { status: 204 });
      },
    });
    try {
      await startCollector(
        { COLLECTOR_PANEL_NOTIFY_URL: `http://127.0.0.1:${panel.port}/internal/notify` },
        async ({ url }) => {
          await fetch(`${url}/v1/track`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              type: "track",
              event: "Signed Up",
              userId: "u1",
              messageId: "n-1",
            }),
          });
        },
      );
      expect(hits).toContain("/internal/notify");
    } finally {
      panel.stop();
    }
  });
});
```

```ts
// collector/tests/quack.test.ts
import { describe, expect, test } from "bun:test";
import { DuckDBInstance } from "@duckdb/node-api";
import { startCollector } from "./helpers";

describe("quack", () => {
  test("second duckdb attaches read-only and cannot insert", async () => {
    await startCollector({ COLLECTOR_QUACK_TOKEN: "panel-token" }, async ({ db }) => {
      await db.connection.run(`CALL quack_serve('quack:localhost', token := 'panel-token')`);
      const reader = await DuckDBInstance.create(":memory:");
      const conn = await reader.connect();
      await conn.run(`ATTACH 'quack:localhost' AS collector (TOKEN 'panel-token', READ_ONLY)`);
      const q = await conn.runAndReadAll(`SELECT count(*) AS n FROM collector.events`);
      expect(Number((q.getRowObjectsJS()[0] as { n: number }).n)).toBeGreaterThanOrEqual(0);
      let failed = false;
      try {
        await conn.run(`INSERT INTO collector.events (message_id) VALUES ('nope')`);
      } catch {
        failed = true;
      }
      expect(failed).toBe(true);
      conn.closeSync();
    });
  });
});
```

If `READ_ONLY` is not a valid ATTACH option on the installed Quack, reject writes with the authorization hook documented in `docs/research/quack.md` and keep the test’s expect (INSERT throws).

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test collector/tests/notify.test.ts collector/tests/quack.test.ts`
Expected: FAIL (notify not wired; Quack may also fail until `LOAD quack`)

- [ ] **Step 3: Implement notify, Quack start, `main.ts`**

Wire notify inside the HTTP handler only after `inserted > 0`. Duplicate-only requests (200) do not notify.

- [ ] **Step 4: Run tests and make sure they pass**

Run: `bun test collector/tests`
Expected: PASS (full collector suite)

- [ ] **Step 5: Commit**

```bash
git add collector
git commit -m "$(cat <<'EOF'
Serve Quack and notify the panel after persist.

EOF
)"
```

---

### Task 8: Embeddable HTTP client

**Files:**
- Create: `packages/client/package.json`
- Create: `packages/client/src/index.ts`
- Create: `packages/client/tests/client.test.ts`

**Interfaces:**
- Consumes: collector HTTP from Task 2–3
- Produces: `createClient(opts: { host: string; writeKey?: string }): { track, identify, page, screen, group, alias, metrics }`
  - Each method POSTs JSON to `${host}/v1/...`. Must not import DuckDB. Must not accept a file path.

- [ ] **Step 1: Write the failing client test**

```ts
import { describe, expect, test } from "bun:test";
import { createClient } from "../src/index";
import { startCollector } from "../../collector/tests/helpers";

describe("app client", () => {
  test("track posts JSON and does not open duckdb", async () => {
    await startCollector({}, async ({ url, db }) => {
      const c = createClient({ host: url });
      await c.track({
        event: "Signed Up",
        userId: "u1",
        properties: { plan: "pro" },
      });
      const q = await db.connection.runAndReadAll(`SELECT event FROM events`);
      expect((q.getRowObjectsJS()[0] as { event: string }).event).toBe("Signed Up");
    });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test packages/client/tests/client.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement `createClient`**

`track` body: `{ type: 'track', event, userId, anonymousId, properties, messageId, context }`. `metrics({ metrics: [...] })` POSTs `/v1/metrics`.

- [ ] **Step 4: Run tests and make sure they pass**

Run: `bun test packages/client/tests/client.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add packages/client
git commit -m "$(cat <<'EOF'
Add an HTTP-only embeddable client.

EOF
)"
```

---

### Task 9: Catalog names, views, house macros, query discovery

**Files:**
- Create: `panel/package.json`
- Create: `panel/src/catalog_name.ts`
- Create: `panel/src/catalog.ts`
- Create: `panel/src/macros.ts`
- Create: `panel/src/queries.ts`
- Create: `panel/src/db.ts`
- Create: `panel/tests/helpers.ts`
- Create: `panel/tests/catalog_name.test.ts`
- Create: `panel/tests/catalog.test.ts`
- Create: `panel/tests/macros.test.ts`
- Create: `panel/tests/queries.test.ts`

**Interfaces:**
- Consumes: collector Quack ATTACH as `collector` (tests may ATTACH a second local file as `collector` if Quack is heavy; prefer ATTACH of the temp collector file only in unit tests that do not claim to test Quack). For catalog/macro tests, open `panel.duckdb`, `ATTACH '${collectorPath}' AS collector (READ_ONLY)`.
- Produces:
  - `encodeCatalogStem(name: string): string` / `decodeCatalogStem(stem: string): string`
  - Encode `%` first, then `/ \ : * ? " < > |` and NUL as `%25 %2F %5C %3A %2A %3F %22 %3C %3E %7C %00`. Trailing space → `%20`, trailing `.` → `%2E`. Do not lowercase. Do not turn interior spaces into hyphens.
  - `viewName(kind: 'event' | 'metric', name: string): string` → `ev_signed_up` / `m_checkout_latency` (lowercase, non `[a-z0-9]` → `_`, collapse repeats).
  - `loadCatalog(root: string): Catalog` where `Catalog = { events: Map<string, string>; metrics: Map<string, string> }`. Name is the decoded stem. Value is the file body, a DuckDB `STRUCT(...)` type. Validate with `SELECT typeof(NULL::<body>)`. No `name` field. No YAML.
  - `applyCatalogViews(connection, catalog)` creates TEMP views. Event view: `SELECT * EXCLUDE (properties), properties::STRUCT(plan VARCHAR, source VARCHAR) AS properties FROM collector.events WHERE event = 'Signed Up'`. Metric views cast `attributes` the same way.
  - `applyHouseMacros(connection)`:
    - `identity(uid, aid)` → `coalesce(uid, aid)`
    - `attr(v, k)` → `variant_extract(v, k)`
    - table macros `tracks(name, since := NULL)` and `metric(name, since := NULL)` as in the spec
  - `discoverQueries(root: string): NamedQuery[]` with `NamedQuery = { name: string; sql: string; source: string }`. Files `queries/*.sql` use the file stem. MDX fences: info string `sql <name>` (name `[A-Za-z_][A-Za-z0-9_]*`). Duplicate names throw `DuplicateQueryError` whose message includes both sources.

- [ ] **Step 1: Write failing tests**

```ts
// panel/tests/catalog_name.test.ts
import { describe, expect, test } from "bun:test";
import { decodeCatalogStem, encodeCatalogStem, viewName } from "../src/catalog_name";

test("Signed Up keeps the space", () => {
  expect(encodeCatalogStem("Signed Up")).toBe("Signed Up");
  expect(decodeCatalogStem("Signed Up")).toBe("Signed Up");
});

test("encodes percent first", () => {
  expect(encodeCatalogStem("a%b/c")).toBe("a%25b%2Fc");
  expect(decodeCatalogStem("a%25b%2Fc")).toBe("a%b/c");
});

test("view names are sql-safe", () => {
  expect(viewName("event", "Signed Up")).toBe("ev_signed_up");
  expect(viewName("metric", "checkout.latency")).toBe("m_checkout_latency");
});
```

```ts
// panel/tests/queries.test.ts
import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { discoverQueries, DuplicateQueryError } from "../src/queries";

test("duplicate names mention both sources", async () => {
  const root = await mkdtemp(join(tmpdir(), "pa-q-"));
  await mkdir(join(root, "queries"), { recursive: true });
  await mkdir(join(root, "pages"), { recursive: true });
  await writeFile(join(root, "queries", "foo.sql"), "SELECT 1");
  await writeFile(join(root, "pages", "a.mdx"), "```sql foo\nSELECT 2\n```\n");
  expect(() => discoverQueries(root)).toThrow(DuplicateQueryError);
});
```

Catalog test: write `catalog/events/Signed Up.struct` with `STRUCT(plan VARCHAR)`, insert one collector event, `applyCatalogViews`, `SELECT properties.plan FROM ev_signed_up`.

Macro test: `SELECT identity('u', NULL)`, `SELECT attr(properties, 'plan') FROM collector.events`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test panel/tests/catalog_name.test.ts panel/tests/queries.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement encode/views/macros/discovery**

Panel `package.json` depends on `@duckdb/node-api` only. Do not add a YAML parser. `openPanelDb(path)` creates the file and `CREATE SCHEMA IF NOT EXISTS cache`. Default path is `data/panel.duckdb`.

- [ ] **Step 4: Run panel unit tests and make sure they pass**

Run: `bun test panel/tests/catalog_name.test.ts panel/tests/catalog.test.ts panel/tests/macros.test.ts panel/tests/queries.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add panel
git commit -m "$(cat <<'EOF'
Map catalog STRUCT files to typed property views.

EOF
)"
```

---

### Task 10: Cache CTAS, parquet, SSE, load gate, notify rebuild

**Files:**
- Create: `panel/src/cache.ts`
- Create: `panel/src/sse.ts`
- Create: `panel/src/http.ts` (cache routes + notify + SSE; pages can wait until Task 12)
- Create: `panel/tests/cache.test.ts`
- Create: `panel/tests/http.test.ts` (notify + index + gate)

**Interfaces:**
- Consumes: `discoverQueries`, `applyHouseMacros`, `applyCatalogViews`, collector ATTACH
- Produces:
  - `CacheEntry = { name: string; generation: number; bytes: number; rows: number; path: string }`
  - `materialize(connection, name, sql, cacheDir): Promise<CacheEntry>` runs `CREATE OR REPLACE TABLE cache.<name> AS <sql>` then `COPY cache.<name> TO '<tmp>' (FORMAT parquet)` then `rename` to `<cacheDir>/<name>.parquet`. Do not cast VARIANT to JSON. Do not cap row count.
  - `writeIndex(cacheDir, entries: CacheEntry[]): void` writes `<cacheDir>/index.json` listing every name.
  - `shouldFetch(entry, maxBytes, maxRows): boolean` is `entry.bytes <= maxBytes && entry.rows <= maxRows`. Defaults `33554432` and `500000`.
  - `CacheHub`: `subscribe(cb)`, `emit(entry)`, used by SSE (`text/event-stream`, data = `JSON.stringify({ name, generation, bytes, rows })`).
  - `POST /internal/notify` rebuilds every discovered query, writes parquet, emits SSE.
  - `GET /cache/index.json` returns the list.
  - `GET /cache/:name.parquet` streams the file. The client uses `shouldFetch` and must not request over-gate names; the handler may still serve them.

- [ ] **Step 1: Write failing cache tests**

```ts
// panel/tests/cache.test.ts
import { describe, expect, test } from "bun:test";
import { materialize, shouldFetch } from "../src/cache";
import { withPanelAgainstCollector } from "./helpers";

test("materialize writes parquet and keeps VARIANT", async () => {
  await withPanelAgainstCollector(async ({ panelDb, collectorDb, cacheDir }) => {
    await collectorDb.connection.run(`
      INSERT INTO events
      (message_id, type, event, user_id, anonymous_id, timestamp, received_at, properties, traits, context)
      VALUES
      ('m', 'track', 'Signed Up', 'u', NULL, now(), now(),
       '{"plan":"pro"}'::JSON::VARIANT, '{}'::JSON::VARIANT, '{}'::JSON::VARIANT)
    `);
    const entry = await materialize(
      panelDb.connection,
      "events_counts",
      `SELECT event, count(*) AS n FROM collector.events GROUP BY ALL`,
      cacheDir,
    );
    expect(entry.rows).toBe(1);
    expect(entry.bytes).toBeGreaterThan(0);
    expect(entry.path.endsWith("events_counts.parquet")).toBe(true);
  });
});

test("load gate rejects over-max rows or bytes", () => {
  expect(shouldFetch({ name: "x", generation: 1, bytes: 10, rows: 500001, path: "p" }, 33554432, 500000)).toBe(false);
  expect(shouldFetch({ name: "x", generation: 1, bytes: 33554433, rows: 1, path: "p" }, 33554432, 500000)).toBe(false);
  expect(shouldFetch({ name: "x", generation: 1, bytes: 100, rows: 10, path: "p" }, 33554432, 500000)).toBe(true);
});
```

HTTP test: start panel with a tiny `cache.max_rows = 0` after materializing one row; a helper `fetchCacheIfAllowed` must not call fetch. SSE: subscribe, `POST /internal/notify`, receive `{ name: 'events_counts' }`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `bun test panel/tests/cache.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement materialize, index, hub, notify route**

Sanitize `cache.<name>`: only allow `NamedQuery.name` matching `^[A-Za-z_][A-Za-z0-9_]*$`. COPY to `${cacheDir}/.${name}.parquet.tmp`, then `rename`. Increment `generation` from previous index or start at 1.

- [ ] **Step 4: Run tests and make sure they pass**

Run: `bun test panel/tests/cache.test.ts panel/tests/http.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add panel
git commit -m "$(cat <<'EOF'
Materialize named queries to cache tables and parquet.

EOF
)"
```

---

### Task 11: Panel git clone, rebase, commit, origin warnings

**Files:**
- Create: `panel/src/git.ts`
- Create: `panel/tests/git.test.ts`
- Create: `template/catalog/events/.gitkeep`
- Create: `template/catalog/metrics/.gitkeep`
- Create: `template/pages/.gitkeep` (real pages in Task 12)

**Interfaces:**
- Consumes: a template git URL (tests use a temp repo created from `template/`)
- Produces:
  - `ensurePanelRepo(dataDir, templateUrl, templateBranch): Promise<string>` — if `dataDir` has no `.git`, `git clone -o template <url> <dataDir>`. Never `git push template`.
  - `rebaseTemplate(repo, branch): Promise<{ ok: true } | { ok: false; conflicts: string[] }>` — `git fetch template` && `git rebase template/<branch>`. On conflict: return conflicts, leave the rebase (`git rebase --abort` only if you cannot list paths; prefer leave in progress and return paths from `git diff --name-only --diff-filter=U`). No `-X ours`.
  - `commitPaths(repo, paths: string[], message: string): Promise<string>` — `git add` those paths, `git commit`. If `user.name` / `user.email` missing, throw `GitIdentityError` (panel HTTP will ask later). Use repo-local config only when the caller passes `{ name, email }`.
  - `pathOnRemote(repo, remote, branch, path): Promise<boolean>` — true if the path exists on `remote/branch` tree.
  - `pushOrigin(repo, branch, forceWithLease: boolean): Promise<{ ok: true } | { ok: false; message: string }>` — never force without lease. Never push `template`.

- [ ] **Step 1: Write failing git tests**

Create two fixture repos in the test: `templateRepo` with `catalog/events/.gitkeep`, `data/.gitkeep`, and the template `.gitignore`, `originRepo` optional. `ensurePanelRepo` clones with remote name `template`. `commitPaths` adding `catalog/events/Signed Up.struct` creates one commit whose message is `catalog: add events/Signed Up.struct`. A second promote `checkout.latency` writes a different path. A file under `data/` other than `.gitkeep` is not committed. Rebase: add a conflicting file on template, expect `{ ok: false, conflicts }` and no push. `pathOnRemote(..., 'template', 'master', 'pages/infer.mdx')` after you add that file on template.

Do not use a fixture named after a real product.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test panel/tests/git.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement git.ts via `Bun.spawn` of `git`**

No interactive git (`-i`). `GIT_TERMINAL_PROMPT=0`.

- [ ] **Step 4: Run tests and make sure they pass**

Run: `bun test panel/tests/git.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add panel template
git commit -m "$(cat <<'EOF'
Clone the panel from template and commit catalog files.

EOF
)"
```

---

### Task 12: Infer, promote, template pages, panel UI

**Files:**
- Create: `panel/src/infer.ts`
- Create: `panel/tests/infer.test.ts`
- Create: `template/pages/infer.mdx`
- Create: `template/pages/events.mdx`
- Create: `template/pages/metrics.mdx`
- Create: `template/queries/events_counts.sql`
- Create: `template/queries/metrics_values.sql`
- Create: `template/components/Chart.tsx`
- Create: `template/components/Kpi.tsx`
- Create: `panel/src/app` Vite + MDX entry (keep under `panel/src/ui/` if the process serves built assets; the cloneable pages live in `template/`)
- Modify: `panel/src/http.ts` (MDX app, parquet, SSE, promote API)
- Modify: `panel/src/main.ts`

**Interfaces:**
- Consumes: catalog encode, `commitPaths`, cache hub, collector tables
- Produces:
  - `inferEvents(connection): Promise<Array<{ event: string; keys: string[] }>>` from `collector.events` using `variant_typeof(properties)` / extract, not `json_keys`.
  - `inferMetrics(connection): Promise<Array<{ name: string; keys: string[] }>>` from `attributes`.
  - `promoteEvent(repo, event, keys: Record<string, string>): Promise<string>` writes exactly one file `catalog/events/<encodeCatalogStem(event)>.struct` whose body is `STRUCT(plan VARCHAR, …)` and `commitPaths` that file only. `promoteMetric` likewise under `catalog/metrics/`.
  - `POST /api/promote` body `{ kind: 'event'|'metric', name: string, keys: Record<string,string> }` → promote + rebuild views.
  - Template SQL `events_counts.sql`: counts by `event` plus `count(DISTINCT identity(user_id, anonymous_id))`. `metrics_values.sql`: `name`, `time`, `value` (raw points).
  - `Chart.tsx`: `echarts-for-react/esm/core` + `echarts/core` with line/bar + `dataset.source` + `encode`. KPI/tables are React, not ECharts.
  - Pages: infer explorer (list names/keys, promote button), generic events, generic metrics. No product-named page.
  - Browser: DuckDB-Wasm loads parquet for names in `index.json` that pass `shouldFetch`. Client SQL may filter/sort/join those tables only. Over-gate names show an error on that tile only.
  - On start: `ensurePanelRepo`, `rebaseTemplate` (stop and surface conflicts), ATTACH Quack (`quack:localhost` + token, `READ_ONLY`), macros, catalog views, materialize all queries.

- [ ] **Step 1: Write failing infer/promote tests**

```ts
test("promote writes one catalog file and one commit", async () => {
  // seed collector with event "Signed Up" properties.plan
  // inferEvents includes { event: 'Signed Up', keys: ['plan'] }
  // promoteEvent → path catalog/events/Signed Up.struct
  // second promoteMetric('checkout.latency') → different path
  // git log -2 --name-only shows one path per commit
});
```

Also assert two promotes do not touch the same path.

- [ ] **Step 2: Run test to verify it fails**

Run: `bun test panel/tests/infer.test.ts`
Expected: FAIL

- [ ] **Step 3: Implement infer, template pages, Vite MDX, wasm load**

Vendor DuckDB-Wasm assets into `panel/public/wasm/` (or the template static dir) so the UI works offline after install. Do not `ATTACH` collector Quack from the browser.

House SQL in template queries uses `FROM`-first and `GROUP BY ALL`.

- [ ] **Step 4: Run tests, then verify the UI**

Run: `bun test`

Start collector + panel against a temp clone. POST a `Signed Up` track and a `checkout.latency` point. Confirm `GET /cache/index.json` lists `events_counts` and `metrics_values`. In the browser: open infer, see those names and keys, promote `Signed Up`, confirm a git commit on that `.struct` file only, open generic events and metrics pages, confirm charts read parquet. Confirm a cache configured under the gate still renders and a name forced over `max_rows` fails only that tile. Confirm `git status` does not list `data/panel.duckdb`.

- [ ] **Step 5: Commit**

```bash
git add panel template
git commit -m "$(cat <<'EOF'
Ship infer explorer and generic event and metric pages.

EOF
)"
```

---

## Self-review

**Spec coverage**

| Spec area | Task |
| --- | --- |
| Segment routes, size, identity, dedup 200 | 2 |
| Thin metrics + default buckets + no ingest merge | 3 |
| OTLP traces/logs/metrics | 4 |
| VARIANT columns, no UNIQUE on append | 1 |
| Triggers fill outbox; opt-out skipped | 5 |
| Relay no path switch; empty upstream; opt-out pause | 6 |
| Quack localhost + read-only panel; flush notify | 7 |
| App client HTTP only | 8 |
| Catalog one-file, encode, variant_extract views, macros, query names | 9 |
| CTAS cache, parquet shred VARIANT, SSE, load gate, notify rebuild | 10 |
| Git clone template, rebase stop, commit on promote, origin lease | 11 |
| Infer, template pages, ECharts dataset, Wasm parquet | 12 |
| Merge job, browser ATTACH collector Quack, Evidence | out of scope |

**Placeholder scan:** Trigger SQL may need a DuckDB-local syntax tweak; the tests lock behavior. Quack `READ_ONLY` attach vs auth hook is decided by the Task 7 test (INSERT must fail).

**Type consistency:** `EventRow` / `MetricRow` / `CollectorConfig` / `CacheEntry` / `NamedQuery` names are reused as written above. Persist is `INSERT` only. Outbox is trigger-only.
