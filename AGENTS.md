## Learned User Preferences

- Own a Segment Spec-like collector in Bun; do not adopt PostHog, RudderStack, Snowplow, or Evidence as the product.
- Keep OpenTelemetry for metrics, traces, and logs beside the Segment-like event API.
- Keep the collector and the panel as separate processes.
- Local-first: a collector on the user's machine writes local DuckDB, local dashboards must work, and an optional uplink pushes to a global collector.
- Build the panel as Bun + Vite + MDX + DuckDB + ECharts. ATTACH the collector over Quack. Materialize named queries with CTAS and parquet. No Evidence.
- Offline must remain possible (vendor Quack and Wasm assets) but is not an air-gap requirement.
- Relay is a table-agnostic outbox (`path` + `body` + `message_id`). DuckDB `AFTER INSERT` triggers fill it. Opt-out skips the loop; local recording stays on.
- The system is product-agnostic: no first-class instrument names, labels, or pages for a specific app. Callers name events and metrics. Catalog is one DuckDB `STRUCT` file per event or metric (`catalog/events/<name>.struct`, `catalog/metrics/<name>.struct`); the filename stem is the name (path-illegal characters percent-encoded). Folder selects the column (`events.properties` vs `metrics.attributes`); the STRUCT body does not repeat the column name. Keep those Segment and OTLP wire names; do not invent a third bag. Product pages live in the instance panel repo.
- Product questions (counts, timings, uniques) are answered from generic metrics (`value`) and event identity, not from hard-coded `track` names. A raw metric point is stored as `count=1`, `sum`/`min`/`max`=`value`, and default-bound `buckets`. Rows may be merged later. Views may still use `quantile_cont(value, …)`.
- Panel is git-native: rebase from `template`, optional `origin` backup/dev with force-with-lease, panel commits on save.

## Learned Workspace Facts

- This repo is a new local-first analytics system: Segment-shaped HTTP ingest plus OTLP, stored in DuckDB. Collector and panel are both Bun.
- The collector is the only writer of the collector `.duckdb`; it persists with `INSERT` so DuckDB 2.0 `AFTER INSERT` triggers fill `relay_outbox` (Appender is not the v1 path if it skips triggers) and serves Quack on localhost. Semi-structured columns are DuckDB `VARIANT`, not `JSON`; HTTP stays JSON.
- The panel never opens the collector `.duckdb` file; it ATTACHes over Quack with a read-only token, writes `cache.*` in `data/panel.duckdb`, and exports parquet under `data/`. The panel worktree tracks only `data/.gitkeep` from `data/`.
- Client load gate defaults: 32 MiB or 500k rows. Backend CTAS is uncapped. SSE notifies the browser of cache rebuilds.
- Quack is not used for app ingest or local-to-global relay. Browser ATTACH to collector Quack is out of v1.
- Relay POSTs `relay_outbox` rows to `{upstream}{path}` and dedups on `message_id`. Triggers set `path` from the domain table (`/v1/batch`, `/v1/metrics`, `/v1/traces`, `/v1/logs`).
- Local and global instances run the same two processes (collector + panel); global has no further hop.
- The embeddable client POSTs events to the local collector daemon; it must not write the shared DuckDB file.
- Domain language lives in `CONTEXT.md` (collector, panel, instance, event, metric, relay, opt-out, catalog, panel repo, template, origin, cache, infer explorer).
- Research notes live in `docs/research/` (`analytics-event-standards.md`, `quack.md`, `evidence.md`, `echarts-react.md`).
