# Product analytics system

Date: 2026-09-13

A local-first collector and a git-native panel. Both processes are Bun. The panel is Vite, MDX, DuckDB, and ECharts. Same pair on a user's machine and on our infra. The local collector may relay accepted data to the global collector unless opt-out is on.

The system is **product-agnostic**. It does not know agent names, slopkit, or any other app. It stores events and metrics as the caller named them. This repo's panel template ships an infer explorer and empty `catalog/`. Product pages and definitions live in that instance's panel repo, not hardcoded here.

Vocabulary is in `CONTEXT.md`. Research notes are in `docs/research/`.

## Goals

- Collect behaviour as Segment-shaped JSON events with caller-chosen event names and properties.
- Collect caller-named metrics as raw numeric points (`name`, `value`, optional attributes). Store each point as a one-observation aggregate (`count=1`, `sum`/`min`/`max`=`value`, default-bound `buckets`). Do not merge rows or compute quantiles on ingest.
- Collect traces, metrics, and logs over OTLP.
- Support distinct-identity counts from event `userId` / `anonymousId` as a generic query, not a baked-in product series.
- Let a user open dashboards against their local instance with no network (after the panel and vendored Wasm/Quack bits are installed).
- Optionally uplink to our collector.
- Author dashboards as SQL and MDX in git. The panel commits; `template` updates rebase; optional `origin` backs up or hosts a dev branch.
- Do not adopt PostHog, RudderStack, Snowplow, or Evidence as the product.

## Non-goals

- Evidence OSS, Evidence Studio, Evidence Cloud, or their warehouse, as the panel.
- Holistics / Looker-style semantic compile, PRQL, or a second query language.
- Per-event relay filters or consent prompts.
- Air-gap certification. Offline must remain possible (vendor Quack and DuckDB-Wasm assets).
- Apps writing DuckDB via Quack or the Appender.
- Quack as the local-to-global hop.
- Browser `ATTACH` to the **collector** Quack (raw `events` / `metrics`). v1 client path is parquet + DuckDB-Wasm. A later fallback may `ATTACH` the **panel** Quack that only exposes `cache.*`.
- Any first-class instrument, label, or page about a specific product in this repo's template.
- Deriving product metrics from `track` names the collector would have to recognize.
- Rebase continuing through conflicts, force-push to `template`, or a 60s poll of collector data.
- Cap on backend materialization size. The client load gate is the only size limit.

## Architecture

An **instance** is one collector, one collector DuckDB file, and one panel (working tree + panel DuckDB + parquet cache).

```
apps  -- HTTP JSON -->  collector  -- Appender -->  collector.duckdb
                              |                         ^
                              | POST localhost          | quack: localhost
                              | (after flush)           | (read-only token)
                              v                         v
                           panel (Bun)  -- ATTACH -->  Quack
                              |  CTAS cache.* , COPY parquet
                              |  SSE --> browser (DuckDB-Wasm)
                              |
                              | HTTP JSON  (unless opt-out)
                              v
                       upstream collector  (same pair, its DuckDB, its panel)
```

Local and global run the same two processes. Global has no further upstream.

**Collector.** Bun process. Accepts HTTP JSON. Only writer to its DuckDB. Uses the in-process Appender. Serves Quack on localhost. Relays `relay_outbox`. After a successful Appender flush, `POST`s localhost on the panel so caches can rebuild.

**Panel.** Bun process. Does not open the collector `.duckdb` file. `ATTACH`es over Quack. Owns a second DuckDB file for `cache.*` tables. Serves Vite-built MDX, SSE, parquet, and git. Generic template pages only in this repo.

**Client (browser).** DuckDB-Wasm reads parquet for named caches. Filter/sort/join SQL is allowed on those tables only. Charts are Apache ECharts via `echarts-for-react`.

**App client.** Small library or curl. POSTs JSON. Must not open the shared file.

## Ingest

Local bind: `127.0.0.1` only, unless configured. Global bind: authenticated. Write key in the `Authorization` header, Segment-style basic auth (key as username, empty password).

### Segment-shaped events

`POST /v1/track` `/v1/identify` `/v1/page` `/v1/screen` `/v1/group` `/v1/alias` `/v1/batch`

Body is JSON. Common fields: `userId` or `anonymousId` (one required), `messageId`, `timestamp`, `context`. `track` requires `event` (opaque string) and optional `properties` (opaque object). The collector does not interpret `event` or property keys. Missing `messageId` is assigned by the collector. `received_at` is collector time. `properties`, `traits`, and `context` are stored as `VARIANT`.

Reject on missing identity, unknown `type`, or a body larger than 32 KiB (batch 4 MiB). Duplicate `messageId` is acknowledged and not appended.

### Metrics and OTLP

`POST /v1/metrics` `/v1/traces` `/v1/logs`

OTLP/HTTP JSON for v1. Protobuf can wait.

`/v1/metrics` also accepts a thin JSON list of points, for callers that do not want a full OTLP envelope:

```json
{
  "metrics": [
    {
      "name": "checkout.latency",
      "unit": "ms",
      "attributes": { "step": "pay" },
      "value": 184,
      "time": "2026-09-13T19:00:00.000Z"
    }
  ]
}
```

Each point is one row. Required: `name`, `value`. Optional: `type`, `unit`, `attributes`, `time`, `count`, `sum`, `min`, `max`, `buckets`. `name` and `attributes` are opaque. `type` is stored if sent and is not validated against an allowlist.

If the caller omits the aggregate fields, the collector writes a one-observation aggregate from `value`:

- `count` = 1
- `sum` = `value`
- `min` = `value`
- `max` = `value`
- `buckets` = default bounds with 1 in the bucket that contains `value`, 0 elsewhere

If the caller sends any of those fields, keep what they sent and fill only the missing ones from `value` (and default bounds for missing `buckets`). The collector does not merge this row with other rows and does not compute quantiles. A later job may merge rows. A panel view may still use `quantile_cont(value, …)` on the raw points.

Default histogram bounds (config, not product): 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, +Inf. Buckets are left-open, right-closed except the first bound, which also catches values at or below it. `+Inf` is the last bound. Stored as `VARIANT` `{ "bounds": [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, null], "counts": [n, …] }` where `null` means +Inf. Callers who send `buckets` use the same shape; ingest casts to `VARIANT`.

OTLP number points (gauge, sum) map to `value`, then the same one-observation fill. OTLP histogram and summary: store a scalar (`sum` or `value`) as `value`; if the payload has explicit buckets, persist them as `buckets`, otherwise fill from `value` and the default bounds.

Do not treat any attribute as identity. High-cardinality labels are the caller's problem.

## Storage

One collector DuckDB file per instance. Collector opens it read-write in-process. Flush the Appender on each accepted HTTP batch and on a short timer so Quack readers are not stuck behind the 204,800-row default.

Do not put `UNIQUE (message_id)` on the append path. Dedup before append.

### `events`

| Column | Type |
| --- | --- |
| `message_id` | VARCHAR |
| `type` | VARCHAR |
| `event` | VARCHAR |
| `user_id` | VARCHAR |
| `anonymous_id` | VARCHAR |
| `timestamp` | TIMESTAMP |
| `received_at` | TIMESTAMP |
| `properties` | VARIANT |
| `traits` | VARIANT |
| `context` | VARIANT |

Relay state lives on `relay_outbox`, not on this table. Opt-out is a row in `collector_config`. Ingest still appends the domain row; the insert trigger writes the outbox row as `skipped` when opt-out is on. Pause the relay loop while opted out.

### `metrics`

One row per accepted point.

| Column | Type |
| --- | --- |
| `message_id` | VARCHAR |
| `name` | VARCHAR |
| `type` | VARCHAR |
| `unit` | VARCHAR |
| `attributes` | VARIANT |
| `time` | TIMESTAMP |
| `received_at` | TIMESTAMP |
| `value` | DOUBLE |
| `count` | BIGINT |
| `sum` | DOUBLE |
| `min` | DOUBLE |
| `max` | DOUBLE |
| `buckets` | VARIANT |

`count`, `sum`, `min`, `max`, and `buckets` are not left null after a successful accept. A raw `value` becomes a one-observation aggregate (see ingest). They exist so a later merge can add rows together (`count` sums, `min`/`max` reduce, `buckets.counts` add pairwise when `bounds` match).

OTLP metrics map into this table. No rename, no allowlist.

### `otel_spans` and `otel_logs`

Accepted payloads plus extracted ids and times. The raw OTLP object is a `payload VARIANT` column. Every accepted row gets a `message_id`: events, metrics, and logs use the caller's id or a collector-assigned one; spans use `trace_id` + `span_id` (joined with a reserved separator) so the outbox has one id column.

Panel may ignore these tables in v1 pages. They still persist. Relay is the outbox, not these tables.

### `relay_outbox`

One row per accepted payload that may go upstream. The relay loop reads only this table.

| Column | Type |
| --- | --- |
| `message_id` | VARCHAR |
| `path` | VARCHAR |
| `body` | VARIANT |
| `relay_state` | VARCHAR (`pending`, `sent`, `skipped`) |
| `received_at` | TIMESTAMP |

`path` is the upstream URL path (`/v1/batch`, `/v1/metrics`, `/v1/traces`, `/v1/logs`). `body` is a `VARIANT` of the payload the upstream ingest endpoint already accepts. The relay loop serializes it to JSON on POST.

DuckDB creates these rows. Ingest only writes the domain table (Appender or `INSERT`), casting request objects to `VARIANT` (`::VARIANT`). An `AFTER INSERT` trigger on each domain table inserts into `relay_outbox` from the new rows (`REFERENCING NEW TABLE`, `FOR EACH STATEMENT`). The trigger sets `path`, builds `body` as `VARIANT`, sets `message_id`, and sets `relay_state` to `skipped` if `collector_config.opt_out` is true, else `pending`.

Requires DuckDB 2.0 triggers ([v2.0 highlights](https://duckdb.org/2026/08/17/duckdb-20-highlights)). If the Appender flush does not fire those triggers, ingest uses `INSERT` on the same connection so they do. The relay loop still does not know about domain tables.

Adding a new kind is: a domain table plus a trigger. Do not change the relay loop.

Opaque objects on disk are `VARIANT`, not `JSON`. The HTTP APIs stay JSON. Ingest casts to `VARIANT` ([VARIANT type](https://duckdb.org/docs/current/sql/data_types/variant)).

The collector does not write derived series. No unique-user job, no product rollups.

The panel owns a **separate** DuckDB file (`data/panel.duckdb`). Schema `cache` holds materialized named queries. This file is not the collector database and is not in git.

## Quack

Collector calls `quack_serve('quack:localhost', token := ...)` after opening the file. Bind localhost. Vendor the extension in the ship so `INSTALL` is not required at runtime.

Replace default authorization. Panel token: read-only. Collector-internal connections stay full access. Apps do not get a Quack token. The browser does not receive the collector token.

## Relay

One loop, no table switch. Select `relay_outbox` where `relay_state = 'pending'`. For each row: `POST {upstream}{path}` with `body` and the write key. On success, mark `sent`. Retry with backoff. Duplicate `message_id` on the upstream is 200 and not appended (same as local ingest).

The loop does not inspect `path` or `body`. v1 triggers write these paths: `/v1/batch` (events), `/v1/metrics`, `/v1/traces`, `/v1/logs`. That mapping is in the trigger SQL, not in the relay.

Upstream URL and write key are collector config. Empty URL means no relay (global instance): outbox rows are not POSTed. Opt-out stops the loop and marks new outbox rows `skipped`. There is no per-kind opt-out.

## Panel

Bun process in-repo (`panel/`). Vite + React + `@mdx-js/mdx`. Charts: `echarts-for-react@3` (import `echarts-for-react/esm/core`) + tree-shaken `echarts@6`. KPI numbers and tables are ordinary React, not ECharts. Binding: SQL rows → `dataset.source`, page writes `series.encode`. See `docs/research/echarts-react.md`.

### Git

The working tree **is** the panel:

| Path | Role |
| --- | --- |
| `catalog/events/*.struct` | One event definition per file |
| `catalog/metrics/*.struct` | One metric definition per file |
| `pages/` | MDX, file routes |
| `queries/` | Named `.sql` (file stem is the cache name) |
| `components/` | React / ECharts wrappers |
| `data/.gitkeep` | Keeps `data/` in git |
| `.gitignore` | Ignores everything else under `data/` |
| `.git` | History |

`data/` holds `panel.duckdb`, parquet cache, and other instance files. The collector DuckDB is not here. Tokens and `.env` stay out of git.

**First run.** If the panel data dir has no repo: `git clone -o template <template-url>`. This project's template is generic: infer explorer, empty `catalog/`, no product event names. A product uses a different clone URL that already has pages and definitions.

**Remotes.** `template` is fetch + rebase only. The panel never pushes `template`. Optional `origin` is backup or a personal/dev ref (branch name is config). Push is a UI action: `git push`. After a template rebase, push uses `--force-with-lease`. If that ref moved under us, stop.

**Update.** `git fetch template` and `git rebase template/<default-branch>` on start, when the user asks, and before push. Conflict: stop, leave the rebase, show paths. No `-X ours`. Catalog files rebase like everything else.

**Warnings.** After fetch, if the user edits a path that exists on `template/<branch>`, mark it “from template” and confirm before save. If they create a path that exists on `origin/<branch>`, confirm or block. Upstream membership is “path exists on that remote tree,” not a handwritten manifest.

**Commits.** Save page, save component, promote-to-catalog: write the file, `git add`, `git commit`. Author is `user.name` / `user.email` in that repo. If missing, the panel asks once and writes **local** git config in that clone only. Commit messages are short and name the path (e.g. `catalog: add events/Signed Up.struct`).

### Catalog and views

One DuckDB `STRUCT` file per event and per metric. Do not put more than one definition in a file. Adding or promoting two different names touches two paths, so a template rebase does not conflict those edits.

The **filename stem is the event or metric name**. There is no `name` field in the file. `Signed Up` is `catalog/events/Signed Up.struct`. `checkout.latency` is `catalog/metrics/checkout.latency.struct`. The body is a DuckDB `STRUCT` type. `catalog/events/` casts `events.properties`. `catalog/metrics/` casts `metrics.attributes`. Those column names stay on the tables because that is what Segment and OTLP send. The STRUCT file does not repeat them. The panel asks DuckDB to parse the body (`NULL::<body>`). Invalid type SQL is an error.

Characters that cannot appear in a single path segment are replaced with a fixed, reversible escape. Encode `%` first, then the rest, so decode is unique:

| Character | Replacement |
| --- | --- |
| `%` | `%25` |
| `/` | `%2F` |
| `\` | `%5C` |
| `:` | `%3A` |
| `*` | `%2A` |
| `?` | `%3F` |
| `"` | `%22` |
| `<` | `%3C` |
| `>` | `%3E` |
| `\|` | `%7C` |
| NUL | `%00` |

Do not lowercase, do not turn spaces into hyphens. A trailing space or trailing `.` on Windows is encoded the same way (`%20`, `%2E`). Decode the stem to get the name used in SQL (`event = 'Signed Up'`). Two different names cannot encode to the same path.

```sql
-- catalog/events/Signed Up.struct
STRUCT(
  plan VARCHAR,
  source VARCHAR
)
```

```sql
-- catalog/metrics/checkout.latency.struct
STRUCT(
  route VARCHAR
)
```

On connect (and when a catalog file changes) the panel creates **temporary** macros and views on its native DuckDB connection (after `ATTACH` Quack). The view casts that table's bag column to the file's STRUCT. Field access is then `properties.plan` or `attributes.route`. Do not store those columns as `JSON`. Names are sanitized for SQL identifiers (`ev_signed_up`, `m_checkout_latency`). Raw `collector.events` / `collector.metrics` remain queryable.

The collector does not persist these views. It does not validate ingest against the catalog.

**Infer explorer.** Generic template page: distinct `event` / `name`, plus keys taken from the row's `VARIANT` bag (`variant_typeof` / extract). Promote writes exactly one new file (`catalog/events/<encoded-name>.struct` or `catalog/metrics/<encoded-name>.struct`) and commits that file only.

### Queries and cache

The panel walks `queries/*.sql` and labeled SQL fences in `pages/*.mdx`. Each name is unique across the instance. Duplicate names are an error.

**Backend (live).** After macros and catalog views, run:

```sql
CREATE OR REPLACE TABLE cache.<name> AS
  -- the named query against collector.* / ev_* / m_*
  SELECT …;
```

Then:

```sql
COPY cache.<name> TO '<cache-dir>/<name>.parquet' (FORMAT parquet);
```

Write parquet to a temp file, then rename. DuckDB has no `CREATE MATERIALIZED VIEW`. CTAS is the materialization. `CREATE VIEW` is not a cache. Leave `VARIANT` columns as `VARIANT`. DuckDB shreds them in parquet. Do not cast them to `JSON` text on export.

**When to rebuild.** On start, when a query or catalog file changes, on “run now”, and when the collector `POST`s after an Appender flush. No interval poll of `max(received_at)`.

**Still live (not the chart path).** Infer explorer, fence preview while editing, “run now” (rebuilds that name, then SSE).

**Client.** DuckDB-Wasm. `GET /cache/index.json` lists every cached name, bytes, rows, generation. Any page may reference any name. Parquet is fetched on first use of that name. Client SQL may `WHERE`, `ORDER BY`, `GROUP BY`, and join cached names. It must not see `collector.*`.

**Load gate.** If `bytes > cache.max_bytes` or `rows > cache.max_rows`, the client does not fetch. That chart or client query fails. Defaults: **32 MiB** and **500 000** rows. Both are panel config. Backend CTAS is not capped.

**SSE.** After a successful rename, the panel emits `{ name, generation, bytes, rows }`. The browser refetches that parquet if it is under the gate. No `index.json` poll.

**Later.** If a result is over the gate (or Wasm Quack load is proven), the client may `ATTACH` a **panel** Quack that only serves `cache.*` read-only. Not v1.

### House SQL

DuckDB friendly SQL on the backend: `FROM`-first, `GROUP BY ALL`, `variant_extract` / dot access on `VARIANT`, prefix aliases. Temporary macros on the panel connection at least: `identity(uid, aid)`, `attr(v, k)` as `variant_extract(v, k)`, table macros `tracks(name, since := NULL)` and `metric(name, since := NULL)`.

A catalog or template view may still recompute from raw points (`count(*)`, `sum(value)`, `quantile_cont(value, 0.5)`). That is query-time and does not replace the per-row aggregate columns.

### Template pages

This repo ships:

- Infer explorer
- Generic metrics list (by `name`, optional attribute key, raw `value` over time)
- Generic events list (counts by `event`, distinct `identity`)

No product-named pages.

## Config

Collector (file or env):

- DuckDB path
- HTTP bind
- Write key (required if not localhost-only)
- Quack token
- Upstream URL and upstream write key
- Opt-out boolean
- Relay interval
- Default histogram bounds (used when ingest fills `buckets` from `value`)
- Panel notify URL (localhost POST after flush)

Panel:

- Quack URI and token
- Panel DuckDB path (default `data/panel.duckdb`)
- Cache directory (default `data/cache`)
- `cache.max_bytes` (default 33554432)
- `cache.max_rows` (default 500000)
- Template git URL and branch
- Origin git URL and branch (optional)
- HTTP bind for the UI / SSE / parquet

## Errors

- Ingest 400: validation. 401: bad write key. 413: too large. 200 on duplicate `messageId`.
- Appender flush failure: 503, do not treat as stored. Do not notify the panel.
- Quack down: charts keep last parquet. Live preview and rebuild fail. Collector still ingests.
- Upstream down: rows stay `pending`. Local ingest unaffected.
- Template rebase conflict: stop, show paths, no push.
- `git push --force-with-lease` rejected: stop, show git’s message.
- Client cache over gate: that load fails. Other tiles on the page still run.
- Duplicate query name: panel refuses to start that refresh; error names both sources.

## Testing

- Collector: HTTP fixtures for each Segment call, thin metric JSON, and OTLP JSON. Arbitrary metric names persist unchanged. Dedup. `properties` / `attributes` / `buckets` / `body` / `payload` are `VARIANT`. A domain insert produces a `relay_outbox` row via trigger (no second append in application code). Opt-out sets new outbox rows to `skipped` and stops POST. Appender/INSERT rows visible after flush. Flush triggers a panel notify POST.
- Quack: second DuckDB process `ATTACH`es and `SELECT`s. Write token rejected for INSERT.
- Relay: fake upstream accepts any `path` + `body`; the loop POSTs `relay_outbox` rows without branching on kind. Duplicate `message_id` does not double-append. Opt-out marks new outbox rows `skipped` and stops POST.
- Panel: clone from the template fixture; one catalog STRUCT file per event/metric produces a view whose typed STRUCT fields appear in `cache.*`; named SQL becomes parquet; SSE fires; a client load over the configured gate fails without fetching; promote writes a single new `.struct` file and a git commit; two promotes of different names do not touch the same path; rebase from a conflicting template commit stops. `data/` besides `.gitkeep` is not committed.
- No fixture named after a real product. No live Evidence, Segment, or Holistics cloud.

## Components

| Unit | Does | Talks to |
| --- | --- | --- |
| Collector HTTP | Validate JSON, assign ids | Domain tables |
| Domain insert | Persist accepted rows | Collector DuckDB |
| Insert trigger | Write `relay_outbox` from NEW rows | `relay_outbox` |
| Flush notify | POST panel after successful flush | Panel HTTP |
| Quack serve | Read access for the panel | Collector DuckDB |
| Relay loop | POST pending `relay_outbox` rows to `{upstream}{path}` | Upstream HTTP |
| Panel DuckDB | ATTACH Quack, macros, views, CTAS `cache.*` | Collector Quack, panel.duckdb |
| Cache export | COPY parquet, atomic rename | Cache dir |
| Panel git | clone, rebase template, commit, push origin | Working tree, remotes |
| Panel HTTP | MDX app, SSE, parquet, index.json | Browser |
| Browser Wasm | Client SQL + ECharts | Parquet, SSE |
| App client | POST JSON | Collector HTTP |

## Open implementation choices

- Whether and when a merge job combines rows (`count`/`sum` add, `min`/`max` reduce, matching `buckets.counts` add).
- Native DuckDB bindings under Bun if the official client is awkward; both processes still run on Bun.
- Confirm Appender flush fires `AFTER INSERT` triggers on DuckDB 2.0; if not, ingest uses `INSERT`.

## References

- `docs/research/analytics-event-standards.md`
- `docs/research/quack.md`
- `docs/research/evidence.md` (rejected as the panel)
- `docs/research/echarts-react.md`
- [Segment Spec](https://www.twilio.com/docs/segment/connections/spec)
- [OTLP HTTP](https://opentelemetry.io/docs/specs/otlp/)
- [DuckDB 2.0 triggers](https://duckdb.org/2026/08/17/duckdb-20-highlights)
- [DuckDB Appender](https://duckdb.org/docs/current/data/appender)
- [DuckDB CREATE TABLE / CTAS](https://duckdb.org/docs/current/sql/statements/create_table)
- [DuckDB VARIANT](https://duckdb.org/docs/current/sql/data_types/variant)
- [Quack](https://duckdb.org/docs/current/quack/overview)
- [echarts-for-react](https://github.com/hustcc/echarts-for-react)
