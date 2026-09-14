# Evidence as the panel

Researched 2026-09-13 against Evidence first-party docs, the OSS DuckDB connector docs, Evidence GitHub, and the DuckDB Quack/concurrency docs already cited in `quack.md`.

**Decision (2026-09-13).** Evidence OSS panel. `ATTACH` the collector over Quack. Periodic source refresh. `SEND_ANONYMOUS_USAGE_STATS=no`. Offline is optional, not a requirement: vendor Quack and skip telemetry so a laptop *can* work without a network, but we do not design around air-gap.

Do not use Evidence Studio's hosted warehouse for this product. That is a different product with extract-to-their-cloud and a small set of live warehouse connectors. DuckDB-on-disk is not one of those live connectors.

## What Evidence is

SQL-in-markdown reports plus charts. OSS app you run yourself. MIT. ([LICENSE](https://github.com/evidence-dev/evidence/blob/main/LICENSE), [self-host](https://docs.evidence.dev/self-host/index.md))

Two layers, from the official first-app / data-sources docs:

1. **Source queries** run against the configured database. `npm run sources` writes the result to parquet. ([data sources](https://docs.evidence.dev/core-concepts/data-sources), [first app](https://docs.evidence.dev/build-your-first-app))
2. **Page queries** (markdown) are always DuckDB SQL against that cache. Charts bind to those results.

There is no supported "run this page query live against the warehouse" mode in OSS. Maintainers said they extract first, and that live external query is future work, likely via DuckDB rather than the warehouse client. ([discussion 3056](https://github.com/evidence-dev/evidence/discussions/3056))

The OSS DuckDB connector (`@evidence-dev/duckdb`) opens a file or `:memory:`. It can run `initialize.sql` on connect, multi-statement setup, `ATTACH`, and DuckDB extensions. Filename is relative to the source directory. ([connector docs](https://evidence-dev-evidence-0.mintlify.app/data-sources/duckdb))

## Why not open the collector file

The collector is a live writer (Appender). DuckDB allows many readers only when nobody writes. Cross-process write+read needs Quack. ([concurrency](https://duckdb.org/docs/current/connect/concurrency))

If Evidence sets `filename: /path/to/collector.duckdb`, it becomes a second process on that file. That is the failure mode Quack exists to avoid.

## How it should connect

Evidence's DuckDB source is `:memory:` (or a scratch file Evidence owns). `initialize.sql` loads Quack and attaches the collector:

```sql
INSTALL quack;
LOAD quack;

CREATE SECRET (
    TYPE quack,
    TOKEN '${EVIDENCE_VAR__QUACK_TOKEN}',
    SCOPE 'quack:localhost'
);

ATTACH 'quack:localhost' AS collector (TYPE quack);
```

Source queries then read `collector.events` (and whatever else we extract). `npm run sources` snapshots them into parquet. Pages compute p50 / unique users / agent popularity in DuckDB SQL on the snapshot.

Local and global are the same Evidence project. Only the Quack URI and token change (`quack:localhost` vs our collector's internal address).

## Offline and Evidence's own endpoints

Self-host does not need an Evidence Studio account. Official publishing docs: run the project as a self-hosted site, no Studio account required. ([publishing](https://docs.evidence.dev/deployment/overview), [self-host](https://docs.evidence.dev/self-host))

Reports then read local parquet / the local DuckDB source. They do not call Evidence Cloud to render.

That is not the same as "no packets leave the machine."

**Telemetry.** Evidence ships `@evidence-dev/telemetry`. Usage events go to Segment. `npm run sources` has hung waiting for that flush when the network is slow or missing. ([PR 2277](https://github.com/evidence-dev/evidence/pull/2277)) Opt out with `SEND_ANONYMOUS_USAGE_STATS=no`. Meltano's Evidence plugin and Evidence's own CI use that variable. ([Meltano evidence utility](https://github.com/meltano/hub/blob/main/_data/meltano/utilities/evidence/meltanolabs.yml), [tests.yml](https://github.com/evidence-dev/evidence/blob/c517228b18b0da3be7529f06686df24e0052f1e2/.github/workflows/tests.yml)) Set it in the panel process. Do not rely on "offline so it fails open."

**Extensions.** `INSTALL quack` in `initialize.sql` talks to DuckDB's extension repository unless the extension is already installed. Vendor `quack` (and any other extension) in the shipped image or user data dir. After that, attach is localhost only.

**Build vs run.** `npm install` / image build needs a registry. A laptop that already has the panel binary and the collector can stay offline. First-time setup cannot.

**"Live" while offline.** Still an extract. The panel process re-runs sources against `quack:localhost`. No Evidence endpoint is involved. Freshness is the last successful extract, not a streaming tail.

Use the OSS app (`@evidence-dev/evidence` + `@evidence-dev/duckdb`), not Studio, not the hosted warehouse, not MotherDuck. The newer `evidence serve` Docker path that "must use a direct connector" is aimed at warehouse connections. Local file / `:memory:` + Quack attach is the offline path.

## Freshness

Dashboards show the last successful source run, not the Appender's latest flush. For a local panel, run sources on a short interval (or when the user opens the panel). That is "live enough" for product analytics. It is not an APM tail.

Do not try to make DuckDB-Wasm on the page `ATTACH quack:`. We already failed that path in ducktable. Keep Quack on the Evidence *source* connection (native DuckDB in the panel process).

## What we will not do

- Evidence Studio warehouse, Fivetran app connectors, or MotherDuck as the store. We already picked DuckDB + our collector.
- Studio "direct connectors" (Snowflake, ClickHouse, BigQuery, Fabric). Useful idea, wrong engines.
- Pointing `filename` at the collector database.
- Letting Evidence write. Collector is the only writer. Quack authz for the panel token stays read-only.

## Fit for the metrics we listed

Page SQL is DuckDB, so `quantile_cont` / `quantile_disc`, `count(distinct user_id)`, and `GROUP BY agent_id` are native. Extract raw-enough event columns so those queries can still re-slice. Pre-aggregate in source queries only when a table is too large to snapshot often.

OTel traces stay in the collector's DuckDB. Extract a thin rollup into Evidence if we want error-rate tiles. Do not dump span trees into parquet.

## Suggested layout

```
apps/panel/                 # Evidence project
  sources/collector/
    connection.yaml         # type: duckdb, filename: :memory:
    initialize.sql          # INSTALL/LOAD quack, ATTACH
    events.sql              # SELECT … FROM collector.events
  pages/
    index.md
    agents.md
    operations.md
```

Panel process: Evidence server + a sources refresh loop. Collector process: HTTP ingest, Appender, `quack_serve`.

## Sources

- [Evidence LICENSE (MIT)](https://github.com/evidence-dev/evidence/blob/main/LICENSE)
- [Evidence self-host](https://docs.evidence.dev/self-host/index.md)
- [Evidence data sources / first app](https://docs.evidence.dev/build-your-first-app)
- [OSS DuckDB connector](https://evidence-dev-evidence-0.mintlify.app/data-sources/duckdb)
- [Direct query discussion](https://github.com/evidence-dev/evidence/discussions/3056)
- [Evidence Studio warehouse vs native connectors](https://docs.evidence.dev/core-concepts/data-sources)
- [DuckDB concurrency](https://duckdb.org/docs/current/connect/concurrency)
