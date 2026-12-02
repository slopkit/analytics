# Function Coverage and profiles get their own tables

Status: accepted (2026-12-02)

## Context

Stalker's Function Coverage (S2) first reached rat as OTLP log records, so it landed in `otel_logs.payload` (a VARIANT bag). Hunt must ask "which functions did this Step's requests cover", by trace id, Request Key, Scenario or Step. That is a lookup on fixed fields, over thousands of functions per Step, and a log row cannot index or aggregate it without unpacking JSON per row. OTLP resource attributes (service) are also dropped on ingest, so Stalker duplicated them onto each record. Profiles (sample-based CPU stacks) have no OTLP JSON signal in the collector at all.

## Decision

- Two tables with typed columns: `function_coverage` (one row per executed function, or per file when granularity is `script`) and `profile_samples` (one row per distinct stack, `frames` a VARIANT list, leaf first). Both are stamped with `instance`, exposed through the per-instance views, and have relay triggers.
- Ingest: `POST /v1/logs` diverts records tagged `stalker.signal=function_coverage` into `function_coverage` (so S2 needs no change); `POST /v1/coverage` and `POST /v1/profiles` take a flat JSON shape that does not need OTLP framing (used by the Rust Sensor, S3). Other log records stay in `otel_logs`.
- Read: `GET /v1/coverage?trace_id=&request_key=&scenario=&step=&service=&file=` returns executed functions grouped by file, counts summed over the deltas, scoped to the caller's instance by the same write-key auth as ingest. rat has no other HTTP read API; the SQL tables are also readable over Quack.
- The catalog (STRUCT files typing `events.properties` and `metrics.attributes`) does not apply: these are fixed columns, not bags. The schema in `collector/src/schema.sql` and `docs/signals.md` is the catalog for them.

## Consequences

- Rows are executed functions only; absence means "did not run in the window", not "unknown".
- Dedup is per row on `message_id` (record `messageId` plus index); a record without a `messageId` is not idempotent on retry, as with logs.
- The panel does not list the new tables yet (its table list is separate); add them there when a page needs them.
