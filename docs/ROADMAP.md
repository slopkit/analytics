# Roadmap

Leftovers from the instance-isolation review (2026-09-15). The plan itself is implemented. These are the holes that are still open.

## Hosted Quack attach

DuckDB 1.5.5 talks Quack as `application/octet-stream` and does not put the token on HTTP (`Authorization`, `?token=`, or `x-quack-token`). The proxy now forwards those frames with the served token, and localhost Quack answers 200, but the native client still reports `quack attach failed`.

Local default is `COLLECTOR_QUACK_PROXY` off, so a laptop panel ATTACHes Quack directly (or falls back to the collector file). Shared deploy multiplexes ingest and Quack on `:80`. Until this handshake works, the hosted panel cannot ATTACH over the proxy.

Do not treat text-SQL ACL as coverage for that path. Binary frames skip `allowQuackSql`. Isolation there is filtered views plus who can reach the collector.

## Text SQL wall

`allowQuackSql` still lets some DuckDB file readers through: `read_json_objects`, `read_json_objects_auto`, `read_ndjson_objects`. Add those names (and keep the list next to DuckDB's table-function docs). String literals can still false-deny (`SELECT 'main.events'`).

## Deploy secrets

`COLLECTOR_WRITE_KEYS` and `COLLECTOR_QUACK_TOKENS` come from GitLab CI variables. The SlopKit write key is public on purpose (Rig embeds it). The collector `/v1` prefix is public; anyone with that write key can stamp `slopkit`.

Production ingest now requires a mapped write key. Pass `writeKey` to `createAnalytics` on a hosted collector. Omit it for a keyless local collector.

## Isolation docs that drifted

The 2026-09-14 spec still says `PANEL_INSTANCE` defaults to the repo directory name and lists the old reserved set. Runtime defaults to `local` and also reserves `_src`, `temp`, `system`, `memory`. The 2026-09-13 design still promises raw `collector.events` stays queryable.

## Later

- Typecheck script (`tsc --noEmit` or equivalent). Span/log `instance` already uses the stamped-row pattern; nothing in CI would catch the next miss.
- Drop dead `CollectorConfig.panelNotifyUrl`.
- `invertMap` should throw on duplicate values, or say why it cannot happen.
- `migrateInstanceColumn` should probe `information_schema.columns` and backfill `defaultInstance`, not swallow every `ALTER` and hardcode `'local'`.
- `proxyQuack` buffers the whole body. Stream again if large frames matter.
- `bind_instance.test.ts` should close DuckDB handles in `try/finally`.
- `sql_names.test.ts` should walk `panel/src/**` and MDX pages, not only infer/catalog plus `queries/`.
