# Analytics guide

Local collector (Segment-shaped HTTP + OTLP JSON into DuckDB) and a panel that reads it and serves generic dashboards.

## Run locally

Install the `rat` binary (`curl -fsSL https://rat.slopkit.dev/install.sh | bash`), then:

```bash
rat init
rat
```

```bash
rat panel
```

`rat` is the collector. It fills the local store path, instance, and Quack token. Override them with env if you need to.

Both instance variables default to `local`, so the two explicit assignments above may be omitted. A shared collector uses comma-separated maps:

```bash
export COLLECTOR_WRITE_KEYS=roast:sk_roast,hurl:sk_hurl,slopkit:sk_slopkit
export COLLECTOR_QUACK_TOKENS=roast:tok_roast,hurl:tok_hurl,slopkit:tok_slopkit
export COLLECTOR_PANEL_NOTIFY_URLS=roast:http://roast/internal/notify,hurl:http://hurl/internal/notify,slopkit:http://slopkit/internal/notify
```

Set each panel's `PANEL_INSTANCE` and `PANEL_QUACK_TOKEN` to its matching map entry. `COLLECTOR_INSTANCE` selects the default local instance and the token served by Quack. Set `PANEL_INTERNAL_TOKEN` on each panel and the same value as `COLLECTOR_PANEL_INTERNAL_TOKEN` on the collector so `/internal/` calls carry the shared secret; `rat` and `rat panel` use `panel-token` locally.

If Quack attach fails, the panel ATTACHes `COLLECTOR_DUCKDB_PATH` read-only so a local demo still works.

A product panel repo is only `pages/`, `queries/`, `catalog/`, and `components/`. Run `rat panel` from that tree, or set `PANEL_REPO_DIR`.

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
