# How to use this local instance

Collector: `http://127.0.0.1:7410`
Panel: `http://127.0.0.1:7411`

The collector writes `collector.duckdb`. The panel ATTACHes it and serves infer plus generic event/metric pages. Both processes need `libstdc++` on Nix (`scripts/with-libstdcxx` or `LD_LIBRARY_PATH` to a gcc lib).

## Start (if not already running)

`rat` is the collector. Install the published binary, then:

```bash
rat init
rat
```

```bash
rat panel
```

A second git repo of pages uses the same process. Set `PANEL_REPO_DIR` to that working tree. Hosted panels also set `PANEL_REPO_URL` so the image can clone the tree into its volume.

`COLLECTOR_INSTANCE` and `PANEL_INSTANCE` both default to `local`. Shared collectors configure instance maps such as `COLLECTOR_WRITE_KEYS=roast:sk_roast,slopkit:sk_slopkit`, `COLLECTOR_QUACK_TOKENS=roast:tok_roast,slopkit:tok_slopkit`, and `COLLECTOR_PANEL_NOTIFY_URLS=roast:http://roast/internal/notify,slopkit:http://slopkit/internal/notify`. Each panel uses the matching `PANEL_INSTANCE` and `PANEL_QUACK_TOKEN`.

Collector ingest has no `GET /` (that URL is 404). The collector only accepts POST. If Quack attach fails, the panel ATTACHes `COLLECTOR_DUCKDB_PATH` read-only.

## Boot and restart

A failed startup logs `panel boot failed: <error>` and exits with status 1, so the supervisor (Kubernetes, systemd, or a shell loop) starts a clean process. Requests that arrive while the boot is still running get a 503 with the body `starting`; `GET /health` answers 200 throughout.

A failed panel repo sync does not stop the boot. The panel logs `panel repo sync failed, using <PANEL_REPO_DIR>: <error>` and serves the pages, queries, and catalog already on disk until the next pull. A first boot that cannot clone the repo has no checkout to fall back on.

## Send data

Events use Segment-shaped JSON. `userId` or `anonymousId` is required. Track needs `event`.

```bash
curl -sS -X POST http://127.0.0.1:7410/v1/track \
  -H 'content-type: application/json' \
  -d '{"type":"track","event":"Signed Up","userId":"u1","properties":{"plan":"pro"}}'
```

Metrics are a thin envelope. `name` and `value` are required. Other attribute keys are opaque.

```bash
curl -sS -X POST http://127.0.0.1:7410/v1/metrics \
  -H 'content-type: application/json' \
  -d '{"metrics":[{"name":"checkout.latency","value":184,"unit":"ms","attributes":{"step":"pay"}}]}'
```

```typescript
import { createAnalytics, LOCAL_COLLECTOR } from "@slopkit/analytics";

const analytics = createAnalytics({
  host: LOCAL_COLLECTOR,
  // writeKey is required when the collector has COLLECTOR_WRITE_KEYS
});

analytics.events.track({
  event: "Signed Up",
  userId: "u1",
  properties: { plan: "pro" },
});

analytics.metrics.record("checkout.latency", 184, {
  unit: "ms",
  attributes: { step: "pay" },
});

await analytics.flush();
analytics.close();
```

The published package is ESM JavaScript in `dist/`, so Node 18+ can `import "@slopkit/analytics"` without Bun. `bun run --filter @slopkit/analytics build` emits that folder; `npm pack` / publish runs the same build.

## Web analytics

Load the browser snippet from the collector. The snippet uses the script URL as
the collector host, so it does not need a `host` option:

```html
<script src="http://127.0.0.1:7410/sdk.js"></script>
<script>
  slopkit.init("write-key");
</script>
```

The npm package requires `host` explicitly:

```typescript
import { init } from "@slopkit/web-analytics";

init({
  writeKey: "write-key",
  host: "http://127.0.0.1:7410",
});
```

Use the write key when connecting to a hosted collector.

Install from the GitLab npm registry (`slopkit/analytics`):

```
@slopkit:registry=https://gitlab.techtailors.net/api/v4/projects/slopkit%2Fanalytics/packages/npm/
```

```bash
npm i @slopkit/analytics
```

A 200 body is `{"success":true}`.

After ingest, refresh caches. This returns HTTP 204 with an empty body. The collector also POSTs the writer instance and root URLs from `COLLECTOR_PANEL_NOTIFY_URLS` when a request resolves at least one row, including a deduplicated retry.

```bash
curl -sS -X POST http://127.0.0.1:7411/internal/notify
```

## Browse

- http://127.0.0.1:7411/ — hub (Events, Metrics, Infer, Cache, Reports tiles), or `pages/root.mdx` when that file exists.
- http://127.0.0.1:7411/events — generic event counts from `cache.events_counts`.
- http://127.0.0.1:7411/metrics — recent metric points from `cache.metrics_log`.
- http://127.0.0.1:7411/infer — infer explorer. Lists event/metric names and VARIANT keys. Promote writes `catalog/events/<name>.struct` or `catalog/metrics/<name>.struct`.
- http://127.0.0.1:7411/cache — named query cache.
- http://127.0.0.1:7411/p — product reports from the panel repo (`pages/**/*.mdx`).

JSON equivalents:

- `GET /api/infer`
- `GET /api/cache/events_counts`
- `GET /api/cache/metrics_values`
- `GET /cache/index.json`
- `POST /api/promote` with `{ "kind": "event"|"metric", "name": "...", "keys": { "field": "VARCHAR" } }`

System pages are generic. Product reports live in the instance panel repo under `/p`.
