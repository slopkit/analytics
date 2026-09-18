# Product analytics

Local collector (Segment-shaped HTTP + OTLP JSON into DuckDB) and a panel that reads it and serves generic dashboards.

## Run locally

From the repo root, in two terminals:

```bash
export LD_LIBRARY_PATH=/nix/store/l7d6vwajpfvgsd3j4cr25imd1mzb7d1d-gcc-14.3.0-lib/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}
export COLLECTOR_DUCKDB_PATH="$PWD/collector.duckdb"
export COLLECTOR_HTTP_PORT=7410
export COLLECTOR_INSTANCE=local
export COLLECTOR_QUACK_TOKENS=local:panel-token
export COLLECTOR_PANEL_NOTIFY_URLS=local:http://127.0.0.1:7411/internal/notify
bun run collector
```

```bash
export LD_LIBRARY_PATH=/nix/store/l7d6vwajpfvgsd3j4cr25imd1mzb7d1d-gcc-14.3.0-lib/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}
export COLLECTOR_DUCKDB_PATH="$PWD/collector.duckdb"
export PANEL_REPO_DIR="$PWD/template"
export PANEL_INSTANCE=local
export PANEL_HTTP_PORT=7411
export PANEL_QUACK_TOKEN=panel-token
bun run panel
```

Both instance variables default to `local`, so the two explicit assignments above may be omitted. A shared collector uses comma-separated maps:

```bash
export COLLECTOR_WRITE_KEYS=roast:sk_roast,hurl:sk_hurl,slopkit:sk_slopkit
export COLLECTOR_QUACK_TOKENS=roast:tok_roast,hurl:tok_hurl,slopkit:tok_slopkit
export COLLECTOR_PANEL_NOTIFY_URLS=roast:http://roast/internal/notify,hurl:http://hurl/internal/notify,slopkit:http://slopkit/internal/notify
```

Set each panel's `PANEL_INSTANCE` and `PANEL_QUACK_TOKEN` to its matching map entry. `COLLECTOR_INSTANCE` selects the default local instance and the token served by Quack.

If Quack attach fails, the panel ATTACHes `COLLECTOR_DUCKDB_PATH` read-only so a local demo still works.

A product panel repo is only `pages/`, `queries/`, `catalog/`, and `components/`. Point this process at that tree:

```bash
export PANEL_REPO_DIR=/path/to/product-panel
bun run panel
```

Hosted, this repo publishes `registry.gitlab.techtailors.net/slopkit/analytics/panel` and deploys the collector on `/v1`. The product repo's `deploy.nix` sets `components.panel.image` to that image and `PANEL_REPO_URL` to itself. The panel clones that URL into `/data/panel` and builds the UI from it. The product repo has no Dockerfile.

## Use it

1. Open http://127.0.0.1:7411/ (infer explorer).
2. Send an event:

```bash
curl -sS -X POST http://127.0.0.1:7410/v1/track \
  -H 'content-type: application/json' \
  -d '{"type":"track","event":"Signed Up","userId":"u1","properties":{"plan":"pro"}}'
```

3. Send a metric:

```bash
curl -sS -X POST http://127.0.0.1:7410/v1/metrics \
  -H 'content-type: application/json' \
  -d '{"metrics":[{"name":"checkout.latency","value":184,"unit":"ms","attributes":{"step":"pay"}}]}'
```

4. Refresh infer. Promote `Signed Up` if you want a catalog STRUCT file under `template/catalog/events/`.
5. Open http://127.0.0.1:7411/events and http://127.0.0.1:7411/metrics.

`GET /cache/index.json` lists materialized query parquet. `GET /api/cache/<name>` returns rows if under the load gate (32 MiB / 500k rows).
