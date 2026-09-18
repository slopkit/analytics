# Shared collector, many instances

Date: 2026-09-14

On our infra, one collector process and one DuckDB file serve many panels. Each panel repo is one **instance**. Rows are stamped `instance` at ingest. Each instance gets a DuckDB schema of views that already apply that filter. A reserved **root** instance sees every row.

Local stays one collector, one file, one panel, one instance.

This extends `2026-09-13-product-analytics-design.md`. Vocabulary is in `CONTEXT.md`. Do not call the slice a namespace.

## Goals

- One collector Deployment and one collector DuckDB on our infra.
- Many panel Deployments, one per panel repo.
- A product panel cannot read another instance’s rows through ordinary SQL (`FROM events`) or by naming `main` / a foreign schema.
- A root panel can read every row for cross-product dashboards.
- Instance schemas appear without hand-run SQL.

## Non-goals

- DuckDB row-level security or rewriting authored SQL (DuckDB cannot inject a `WHERE`; we also do not rewrite `collector.events` in the panel).
- One DuckDB file per instance.
- A collector HTTP SQL API that replaces Quack.
- Letting the client body choose `instance`.
- Using `namespace` as the column or glossary name.
- Changing the local 1:1 laptop shape.

## Why views, not query rewrite

DuckDB has no RLS. Quack’s authorization hook is allow-or-deny on the SQL text, on a fresh connection that cannot `SET search_path` for the panel ([Quack security](https://duckdb.org/docs/current/quack/security)). The hook also does not receive the client token, so it cannot tell roast from hurl when both send `FROM events`.

The filter lives in a view. The panel binds those views as `<instance>.collector.events` and `USE`s that schema, so authored SQL is `FROM events`. The wall is what names a session may use (`_src`, `main`, foreign schemas).

## Instance

An instance name is a DuckDB schema name: `^[A-Za-z_][A-Za-z0-9_]*$`. It is `PANEL_INSTANCE`, defaulting to the panel repo directory name when that name matches. Reserved: `main`, `cache`, `information_schema`, `pg_catalog`. `root` is reserved for the unfiltered instance.

One write key maps to exactly one instance. One Quack token maps to exactly one instance. One panel Deployment maps to exactly one instance. Several keys must not share an instance in v1.

## Ingest

Keep Segment-style `Authorization: Basic` (key as username, empty password). Config is a map, not a single `COLLECTOR_WRITE_KEY`:

```
COLLECTOR_WRITE_KEYS=roast:sk_roast,hurl:sk_hurl,root:sk_root
```

Format: comma-separated `instance:key`. Keys are unique. Duplicate instance or key at boot is a fatal config error.

The collector ignores `instance` on the JSON body. It stamps the column from the key. Unknown or missing key on a collector that has a non-empty map is 401.

If `COLLECTOR_WRITE_KEYS` is empty and `COLLECTOR_WRITE_KEY` is set, that single key maps to `COLLECTOR_INSTANCE` (default `local`). If both are empty, localhost stays open (no 401) and every row is stamped `COLLECTOR_INSTANCE`.

Add `instance VARCHAR` to `events`, `metrics`, `otel_spans`, and `otel_logs`. Existing local files: `ALTER TABLE` add the column, backfill `local`.

Relay to us uses `COLLECTOR_UPSTREAM_WRITE_KEY`. The global collector stamps again from that key. A laptop cannot become `root` by putting it on the row.

## Schemas

The write-key map is the list of instances (plus `COLLECTOR_INSTANCE` when the map is empty).

On collector start, and again on the first accepted write for an instance, the collector runs:

```sql
CREATE SCHEMA IF NOT EXISTS roast;
CREATE OR REPLACE VIEW roast.events AS
  SELECT * FROM main.events WHERE instance = 'roast';
```

Same for `metrics`, `otel_spans`, `otel_logs`. `root` views have no `WHERE`:

```sql
CREATE SCHEMA IF NOT EXISTS root;
CREATE OR REPLACE VIEW root.events AS SELECT * FROM main.events;
```

The panel never issues this DDL. A new `instance:key` in the map is enough; the next start or first write creates the schema.

## Panel

DuckDB’s qualifier is `catalog.schema.table`. Authored SQL is unqualified: `FROM events`, `FROM metrics`. Fully qualified it is `<instance>.collector.events`. We do not rewrite query text. We do not keep `FROM collector.events` (that would mean catalog `collector`). Query files never contain `USE`.

`PANEL_INSTANCE` is the catalog name. After opening the panel file and ATTACHing Quack under an internal alias (`_src`), the panel always emits:

```sql
ATTACH ':memory:' AS roast;
CREATE SCHEMA roast.collector;
CREATE VIEW roast.collector.events AS SELECT * FROM _src.roast.events;
-- same for metrics, otel_spans, otel_logs
USE roast.collector;
```

That `USE` is panel startup, every connection that runs infer, catalog views, or CTAS. Authors do not write it. Infer, catalog TEMP views, template queries, and demo queries use `FROM events` / `FROM metrics`. `cache` stays on the panel file catalog; CTAS names `<panel-catalog>.cache.<query>`. Authored queries do not name `_src`.

Each panel ATTACHes Quack with **its** token:

```
COLLECTOR_QUACK_TOKENS=roast:tok_roast,hurl:tok_hurl,root:tok_root
PANEL_QUACK_TOKEN=tok_roast
```

The Quack token is not a write key. A dashboard token must not be accepted on `/v1`.

## Isolation wall

Base tables stay in `main`. Product views filter. Root views do not.

DuckDB will still run `SELECT * FROM main.events` if someone is allowed to name `main`. Quack’s default policy allows every query. Enforcement is the collector’s existing Quack HTTP proxy (the multiplex on `:80`), which already sees the client token.

For a product token the proxy admits only read-only statements that do not mention `main` or any other instance schema as a qualifier. `FROM events` is fine. `FROM main.events`, `FROM hurl.events`, and DML are not. The root token may mention `root` and `main` and every instance schema; it is still read-only.

Strip comments before the name check. Prefer DuckDB’s parser when we can call it from the collector; otherwise reject identifier tokens that match `main` or a foreign instance. Do not use a prefix regex on the whole string as the only check (Quack’s own docs show why `WITH … INSERT` slips through).

Locally `COLLECTOR_QUACK_PROXY` stays off. There is one instance and no foreign schema to steal.

## Notify

On an accepted write, notify that instance’s panel and the root panel (when configured). Other product panels do not rebuild.

```
COLLECTOR_PANEL_NOTIFY_URLS=roast:http://panel-roast/internal/notify,root:http://panel/internal/notify
```

Local: a single `COLLECTOR_PANEL_NOTIFY_URL` as today.

## Deploy

One Push app (`analytics`). One collector component: `/v1`, the DuckDB file, write-key map, Quack proxy.

One panel component per instance, same image, different env (`PANEL_INSTANCE`, Quack token, `PANEL_REPO_DIR`). Root owns `/` on `analytics.slopkit.dev`. Product panels use `component.domain` (for example `roast.analytics.slopkit.dev`), not a path under root.

Adding an instance: a write key, a Quack token, a notify URL, a panel component, a panel repo. No second collector. The schema is created by the collector.

## Tests

- Write key `roast` stamps `instance = 'roast'`; body `instance` is ignored.
- Unknown key is 401 when the map is set.
- First write or boot creates `roast.*` views; `root.*` views have no filter.
- After `USE roast.collector`, `FROM events` reads roast rows only. `FROM _src.main.events` is denied.
- Proxy: product token + `FROM main.events` is denied; product token + `FROM root.events` is denied; root token + `FROM events` sees all rows.
- Relay: upstream stamps from the uplink key, not from the payload.
- Empty map and no `COLLECTOR_WRITE_KEY`: no 401, stamp `COLLECTOR_INSTANCE` (default `local`).
