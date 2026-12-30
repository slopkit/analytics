# Analytics: agent rules

`CONTEXT.md` is the vocabulary: use its terms and avoid the ones it lists under _Avoid_. README, `USAGE.md` and `docs/guide.md` cover running, sending data, shared collectors and hosted panels.

## Product

- Analytics is its own SlopKit product: a Segment-Spec-like collector in Bun, decoupled from Rig (leave Rig out of it). PostHog, RudderStack, Snowplow and Evidence are not the product, and none of them gets adopted as it.
- Keep OpenTelemetry for metrics, traces and logs beside the Segment-like event API.
- The panel is gawk (`slopkit/gawk`). This repo holds no dashboard code: a missing page component or panel feature goes into gawk, and `template/` holds the pages, queries and `config.yaml` that `rat init` copies.
- Collector and panel stay separate processes, deployed as separate services.
- Local-first: the collector on the user's machine writes local DuckDB so nothing is lost offline, local dashboards work, and an optional uplink relays to a global collector. Offline must stay possible (vendored Quack and Wasm assets); an air gap is not a requirement.
- Users run the published `rat` binary. Docs and messages never send them to `bun run` or a clone of this repo.
- `rat panel` never looks `gawk` up on `PATH`: there it is usually GNU awk.
- This is a new project with no backwards compatibility: when a design is better, change call sites, SQL, env and wire names with it.

## Product-agnostic

- No instrument names, labels or pages for a specific app. Callers name their events and metrics; product questions (counts, timings, uniques) come from generic metric `value`s and event identity, not hard-coded `track` names.
- Keep the Segment and OTLP bag names (`events.properties`, `metrics.attributes`); invent no third bag.
- The template's pages (`events`, `metrics`, `infer`) are generic. Product reports live in the product's own panel repo.
- `@slopkit/web-analytics` is an ordinary caller: it gets no page in the template and never records form field values.

## Security

Treat ingested event and metric payloads as untrusted. A query or page in `template/` must not fail or run code because of what a row holds.

## Storage and transport

- The collector is the only writer of its DuckDB. It persists with `INSERT` so the `AFTER INSERT` triggers fill `relay_outbox`; a write path that bypasses triggers (the DuckDB Appender) would silently drop relay rows.
- The relay outbox stays table-agnostic (`path`, `body`, `message_id`). Opt-out stops the relay loop; local recording stays on.
- Quack carries panel reads only: not app ingest, not local-to-global relay. Browser ATTACH to the collector's Quack is out of v1.
- A query in `template/` that shows `VARIANT` data casts it with `::JSON`, or the browser gets DuckDB's text form.
- Gawk's DuckDB may be newer than the collector's. `check:panel-repo` runs the template on the released gawk with this repo's collector.
- `@slopkit/analytics` (the SDK) POSTs over HTTP and never writes DuckDB or touches cookies. `@slopkit/web-analytics` is the only layer that owns cookies and instruments the page. The instance is never an SDK argument: the collector stamps it from the write key.
