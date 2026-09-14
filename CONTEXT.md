# Product analytics

Local-first event collection with an optional uplink to our collector, and a git-native panel on each instance.

## Language

**Collector**:
The Bun process that accepts Segment-shaped events and OTLP, writes DuckDB, and may relay events, metrics, spans, and logs upstream.
_Avoid_: ingest, agent, sidecar, server

**Panel**:
The Bun process that attaches to an instance's DuckDB over Quack, materializes named queries, and serves MDX dashboards.
_Avoid_: studio, warehouse, BI tool, frontend, Evidence

**Instance**:
One collector, one collector DuckDB file, and one panel (plus that panel's working tree and cache). Local on a user's machine, or global on our infra.
_Avoid_: deployment, environment, node

**Event**:
A Segment-shaped HTTP JSON record (`identify`, `track`, and the rest) stored as a row. Semi-structured fields (`properties`, `traits`, `context`) are DuckDB `VARIANT`. Apps send it over HTTP, never over Quack or the Appender.
_Avoid_: span, log, metric, observation

**Metric**:
A caller-named numeric point (`name` + `value`) with optional opaque attributes. On ingest, a raw `value` is stored as a one-observation aggregate: `count=1`, `sum`/`min`/`max`=`value`, and `buckets` with 1 in the matching default bound. A later merge can add rows. A view may still use `quantile_cont(value, …)`.
_Avoid_: track event, product series, slopkit metric

**Relay**:
Forwarding `relay_outbox` rows (path + body) to an upstream collector, unless opt-out is on. DuckDB insert triggers create those rows. The loop does not know which domain table produced a row.
_Avoid_: replication, sync, Quack attach, per-event filter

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
A generic page that lists event and metric names and object keys from `VARIANT` columns, and can write one catalog file per name.
_Avoid_: auto-schema, tracking plan sync
