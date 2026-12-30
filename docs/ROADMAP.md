# Roadmap

Leftovers from the instance-isolation review (2026-09-15). The plan itself is implemented. These are the holes that are still open.

## Hosted Quack attach

DuckDB 1.5.5 talks Quack as `application/octet-stream` and does not put the token on HTTP (`Authorization`, `?token=`, or `x-quack-token`). The proxy now forwards those frames with the served token, and localhost Quack answers 200, but the native client still reports `quack attach failed`.

The default is `COLLECTOR_QUACK_PROXY` off, and gawk attaches to the Quack port (`quackUri`). Until this handshake works, no panel can ATTACH over the proxy, and Quack serves only the default instance's token, so products that share a collector cannot get tokens of their own.

Do not treat text-SQL ACL as coverage for that path. Binary frames skip `allowQuackSql`. Isolation there is filtered views plus who can reach the collector.

## Text SQL wall

`allowQuackSql` still lets some DuckDB file readers through: `read_json_objects`, `read_json_objects_auto`, `read_ndjson_objects`. Add those names (and keep the list next to DuckDB's table-function docs). String literals can still false-deny (`SELECT 'main.events'`).

## Deploy secrets

`COLLECTOR_WRITE_KEYS` and `COLLECTOR_QUACK_TOKENS` come from GitLab CI variables. The SlopKit write key is public on purpose (Rig embeds it). The collector `/v1` prefix is public; anyone with that write key can stamp `slopkit`.

Production ingest now requires a mapped write key. Pass `writeKey` to `createAnalytics` on a hosted collector. Omit it for a keyless local collector.

## Isolation docs that drifted

The 2026-09-13 and 2026-09-14 specs describe a panel in this repo; gawk replaced it. The 2026-09-14 spec lists the old reserved set of instance names; the collector also reserves `_src`, `temp`, `system`, `memory`. The 2026-09-13 design still promises raw `collector.events` stays queryable.

## Later

- Typecheck script (`tsc --noEmit` or equivalent). Span/log `instance` already uses the stamped-row pattern; nothing in CI would catch the next miss.
- `invertMap` should throw on duplicate values, or say why it cannot happen.
- `migrateInstanceColumn` should probe `information_schema.columns` and backfill `defaultInstance`, not swallow every `ALTER` and hardcode `'local'`.
- `proxyQuack` buffers the whole body. Stream again if large frames matter.
- `bind_instance.test.ts` should close DuckDB handles in `try/finally`.
