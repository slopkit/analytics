# Analytics: agent rules

`CONTEXT.md` is the vocabulary: use its terms and avoid the ones it lists under _Avoid_. README, `USAGE.md` and `docs/guide.md` cover running, sending data, shared collectors and hosted panels.

## Product

- Analytics is its own SlopKit product: a Segment-Spec-like collector in Bun, decoupled from Rig (leave Rig out of it). PostHog, RudderStack, Snowplow and Evidence are not the product, and none of them gets adopted as it.
- Keep OpenTelemetry for metrics, traces and logs beside the Segment-like event API.
- Collector and panel stay separate processes, deployed as separate services.
- Local-first: the collector on the user's machine writes local DuckDB so nothing is lost offline, local dashboards work, and an optional uplink relays to a global collector. Offline must stay possible (vendored Quack and Wasm assets); an air gap is not a requirement.
- Users run the published `rat` binary or the container images. Docs and messages never send them to `bun run` or a clone of this repo.
- This is a new project with no backwards compatibility: when a design is better, change call sites, SQL, env and wire names with it.

## Product-agnostic

- No instrument names, labels or pages for a specific app. Callers name their events and metrics; product questions (counts, timings, uniques) come from generic metric `value`s and event identity, not hard-coded `track` names.
- Keep the Segment and OTLP bag names (`events.properties`, `metrics.attributes`); invent no third bag.
- System pages (`/events`, `/metrics`, `/infer`, `/cache`) live in this repo. Product reports live in the instance's panel repo under `/p`.
- `@slopkit/web-analytics` is an ordinary caller: it gets no first-class panel page (no `/web`) and never records form field values.

## Security

Treat ingested event and metric payloads, and catalog files, as untrusted: panel rendering and APIs must not let row or catalog data cause XSS, CSRF or the like.

## Storage and transport

- The collector is the only writer of its DuckDB. It persists with `INSERT` so the `AFTER INSERT` triggers fill `relay_outbox`; a write path that bypasses triggers (the DuckDB Appender) would silently drop relay rows.
- The relay outbox stays table-agnostic (`path`, `body`, `message_id`). Opt-out stops the relay loop; local recording stays on.
- Quack carries panel reads only: not app ingest, not local-to-global relay. Browser ATTACH to the collector's Quack is out of v1.
- Quack cannot scan the same table twice in one statement, so the panel copies the collector tables a query names into `cache.*` before materializing it.
- `@slopkit/analytics` (the SDK) POSTs over HTTP and never writes DuckDB or touches cookies. `@slopkit/web-analytics` is the only layer that owns cookies and instruments the page. The instance is never an SDK argument: the collector stamps it from the write key.

## Panel

Bun + Vite + MDX + DuckDB + ECharts. Pages are MDX file routes and charts are MDX components, not raw HTML. HMR stays on in development; only production disables it. The panel is git-native: it rebases its repo onto `template`, commits on save, and may force-with-lease to an optional `origin`.
