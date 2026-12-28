# Product analytics

Local-first event collection with an optional uplink to our collector, and a git-native panel on each instance.

## Language

**Collector**:
The process that accepts Segment-shaped events and OTLP, writes DuckDB, and may relay events, metrics, spans, and logs upstream. Locally that process is the `rat` binary.
_Avoid_: ingest, agent, sidecar, server

**Rat**:
The collector binary. A bare `rat` is the collector. `rat panel` starts the local panel. `rat init` copies the template into a panel repo. Users install the published binary, not bun.
_Avoid_: `bun run`, wrapping or spawning a separate collector process, telling people to clone slopkit/analytics to run locally

**Panel**:
The Bun process that attaches to an instance's DuckDB over Quack, materializes named queries, and serves MDX dashboards.
_Avoid_: studio, warehouse, BI tool, frontend, Evidence

**Instance**:
One panel, that panel's working tree and cache, and one slice of collector data. Every domain row is stamped `instance`. Locally the instance also owns the collector and the DuckDB file. On our infra, many instances share one collector and one file. The name is a DuckDB schema on the collector (`roast`, `root`) and the panel catalog. The panel emits `USE <instance>.collector` on startup. Each instance has collector views that expose only its rows (root is unfiltered). The panel exposes them as `<instance>.collector.events`. Authored SQL is `FROM events`. Tokenless binary Quack frames rely on filtered views and network placement; text SQL requires a mapped HTTP token and passes an allow-list.
_Avoid_: namespace, deployment, environment, node, tenant

**Root**:
The reserved instance whose views are `SELECT *` from `main` (every product). Its write key stamps `instance = 'root'`. Its Quack token may name `main` and every instance schema. Product tokens may not.
_Avoid_: admin, global (unless you mean our hosted collector), superuser

**Write key**:
The Segment-style `Authorization: Basic` secret on `/v1`. The collector maps each key to one instance and stamps that column. It is not the Quack token.
_Avoid_: namespace, API key (unless you mean this header), Quack token

**Ingest rate limit**:
A token bucket per write key and per client source, checked before the collector reads a request body. Over the limit is `429` with `retry-after`; a rate of `0` disables it. Each collector process limits on its own.
_Avoid_: quota, WAF, billing limit

**SDK**:
The `@slopkit/analytics` library. Apps call `createAnalytics` and POST events and metrics to a collector over HTTP. It is not the panel and it does not speak Quack.
_Avoid_: embeddable client, Quack client, DuckDB writer, web analytics

**Web analytics**:
The `@slopkit/web-analytics` browser package. It wraps the SDK, keeps identity in memory (or in first-party cookies with `cookies: true`), and auto-instruments the page. The collector serves its IIFE at `/sdk.js`.
_Avoid_: embeddable client, analytics.js, SDK (unless you mean `@slopkit/analytics`)

**Daily visitor id**:
The `anonymous_id` the collector gives events and metrics sent without cookies: a keyed hash of instance, IP address and user agent. The key is the day's salt, which is deleted at midnight UTC. Marked `anonymousIdScope: "day"`.
_Avoid_: fingerprint, device id, anonymized user

**Event**:
A Segment-shaped HTTP JSON record (`identify`, `track`, and the rest) stored as a row. Semi-structured fields (`properties`, `traits`, `context`) are DuckDB `VARIANT`. Apps send it over HTTP, never over Quack or the Appender. A Segment `page` row leaves `event` null; infer and system queries name that row by `type`.
_Avoid_: span, log, metric, observation

**Metric**:
A caller-named numeric point (`name` + `value`) with optional opaque attributes. On ingest, a raw `value` is stored as a one-observation aggregate: `count=1`, `sum`/`min`/`max`=`value`, and `buckets` with 1 in the matching default bound. A later merge can add rows. A view may still use `quantile_cont(value, …)`.
_Avoid_: track event, product series, slopkit metric

**Function Coverage**:
The functions (with file, position and execution count) that ran while serving the requests of one Request Key, as a Stalker Sensor reports them. Stored one row per executed function in its own table, with the Request Key's Scenario and Step split out for querying. Read back per trace id, Request Key, Scenario or Step.
_Avoid_: code coverage, log, span, event

**Request Key**:
The baggage entries (default `hunt.scenario` and `hunt.step`) a Sensor files a request's Signals under. Stored whole as `request_key`, with Scenario and Step as their own columns.
_Avoid_: correlation id, tag

**Profile**:
A sample-based CPU profile: stacks (frames, leaf first) with a value each, a sample type, a unit and a sampling period. Stored one row per distinct stack.
_Avoid_: trace, metric, flame graph

**Relay**:
Forwarding `relay_outbox` rows (path + body) to an upstream collector, unless opt-out is on. `COLLECTOR_RELAY=0` keeps no such rows. DuckDB insert triggers create those rows. The loop does not know which domain table produced a row.
_Avoid_: replication, sync, Quack attach, per-event filter

**Change stream**:
The collector's `GET /ws/events` server-sent events stream. An ingest that inserts rows sends `ChangeEvent {instance, tables, seq}` frames to the subscribers holding that instance's Quack token, and a `root` token sees every instance. A consumer resumes with `Last-Event-ID`; the sequence is stored in `collector_change_seq` while the replay backlog is in memory.
_Avoid_: WebSocket, webhook, callback, notify URL (that is the panel refresh POST)

**Opt-out**:
One local switch that stops all relay. The collector still writes the local DuckDB.
_Avoid_: consent prompt, sampling, allowlist

**Catalog**:
Git files that type the bag column on one event or metric name. One DuckDB `STRUCT` file per name: `catalog/events/<name>.struct` casts `events.properties`; `catalog/metrics/<name>.struct` casts `metrics.attributes`. The filename stem is the name; only path-illegal characters are percent-encoded. Those columns stay `VARIANT` on disk. The STRUCT file does not name the column.
_Avoid_: tracking plan, schema registry, Iglu, semantic layer

**Panel repo**:
The git working tree the panel serves: `catalog/`, `pages/`, `queries/`, `components/`, and `data/` (only `data/.gitkeep` is tracked). Not the collector DuckDB.
_Avoid_: project, app, dashboard pack

**Template**:
The git remote used only to update the generic explorer. The panel rebases onto it and never pushes it.
_Avoid_: origin, upstream (unless you mean git `origin`)

**Origin**:
Optional git remote for backup or a personal/dev branch. The panel commits here and may force-with-lease after a template rebase.
_Avoid_: template

**Cache**:
Named query results as tables in a panel-owned DuckDB file, exported to parquet for the browser.
_Avoid_: source refresh, Evidence sources, snapshot (except the `snapshot` table-prefix we rejected)

**Infer explorer**:
A generic page that lists event and metric names and object keys from `VARIANT` columns, and can write one catalog file per name. `page` rows appear under the name `page`.
_Avoid_: auto-schema, tracking plan sync
