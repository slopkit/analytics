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

`COLLECTOR_INSTANCE` and `PANEL_INSTANCE` both default to `local`. Shared collectors configure instance maps such as `COLLECTOR_WRITE_KEYS=roast:sk_roast,slopkit:sk_slopkit`, `COLLECTOR_QUACK_TOKENS=roast:tok_roast,slopkit:tok_slopkit`, and `COLLECTOR_PANEL_NOTIFY_URLS=roast:http://roast/internal/notify,slopkit:http://slopkit/internal/notify`. Each panel uses the matching `PANEL_INSTANCE` and `PANEL_QUACK_TOKEN`. The collector sends `COLLECTOR_PANEL_INTERNAL_TOKEN` as `X-Internal-Token` to every panel notify; the panel checks `PANEL_INTERNAL_TOKEN` and rejects every `/internal/` path with 401 when it is unset or empty. `rat` and `rat panel` default both to `panel-token` locally.

Collector ingest has no `GET /` (that URL is 404). The collector only accepts POST. If Quack attach fails, the panel ATTACHes `COLLECTOR_DUCKDB_PATH` read-only.

## Boot and restart

A failure during boot logs `panel boot failed: <error>` and exits with status 1. Under a supervisor that restarts exited processes (Kubernetes, systemd, a shell loop), the panel comes back on its own. Run `rat panel` directly and the exit ends `rat` too, so the panel stays down until you start it again. Failures before the boot starts exit with a plain stack trace and no prefix: an invalid or reserved `PANEL_INSTANCE`, or a port already in use. Requests that arrive while the boot is still running get a 503 with the body `starting`; `GET /health` answers 200 throughout.

A transient git or DNS failure in the panel repo sync does not stop the boot. The panel logs `panel repo sync failed, using <panel repo path>: <error>` and serves the pages, queries, and catalog already on disk until the next pull. The path is `PANEL_REPO_DIR`, or the working directory when the variable is unset. A first boot that cannot clone the repo has no checkout to fall back on: the boot carries on with an empty tree, so the panel serves the system pages and no product pages until a clone succeeds.

A rebase conflict against the panel repo is not transient. The boot logs `panel repo sync failed, using <panel repo path>: rebase conflict: <files>` and continues over a worktree parked mid-rebase. A conflicted page fails the MDX build and a conflicted catalog file fails `refresh`, so those boots die with `panel boot failed:` and status 1; a conflicted query only leaves that cache entry in error. In every case the worktree stays mid-rebase and later boots hit the same rebase, so fix it in the panel repo path (`git rebase --abort`, or resolve and `git rebase --continue`) before the next deploy.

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

The published package is ESM JavaScript in `dist/`, so Node 18+ can `import "@slopkit/analytics"` without Bun; Bun loads the TypeScript in `src/` directly, as this workspace does. `bun run --filter @slopkit/analytics build` emits `dist/`; `npm pack` / publish runs the same build.

## Command-line tools

`@slopkit/analytics/cli` (Node and Bun) and the Rust crate's `cli` feature (`slopkit_analytics::cli`) record one `cli.command.completed` event per command. It carries `product`, `command` (a path from a list the tool passes in, never its arguments), `exitCode`, `durationMs`, `cliVersion`, `os`, `arch` and `ci`, plus the metric points `<product>.cli.command_count` and `<product>.cli.duration_ms`.

```typescript
import { commandPath, createCliTelemetry } from "@slopkit/analytics/cli";

const telemetry = createCliTelemetry({ product: "tool", version: "1.2.3", writeKey: "sk_..." });
const args = process.argv.slice(2);
if (args[0] === "analytics") process.exit(telemetry.command(args[1]));
const code = await telemetry.run(args, commandPath(args, ["build", "config set"]), () => main(args));
process.exit(code);
```

```rust
use slopkit_analytics::cli::{command_path, CliTelemetry};

let telemetry = CliTelemetry::new("tool", env!("CARGO_PKG_VERSION"), "sk_...");
let args: Vec<String> = std::env::args().skip(1).collect();
let code = telemetry.run(&args, &command_path(&args, &["build", "config set"]), || run(&args));
std::process::exit(code);
```

The first recorded command creates an anonymous installation id in `<data dir>/<product>/analytics-install-id` and prints a four-line notice to stderr. Help, version, completion and `analytics` itself never record. The send is bounded to one second.

Users turn it off with `<product> analytics off` (which writes `enabled = false` to `<config dir>/<product>/analytics.toml`), `DO_NOT_TRACK=1`, or `SLOPKIT_ANALYTICS=off`. `SLOPKIT_ANALYTICS_HOST` and `SLOPKIT_ANALYTICS_WRITE_KEY` point a tool at another collector.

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

Every instrument is on by default. Turn one off with `instruments`, for example
on a site whose links show people's names or posts (a `Click` carries up to 256
characters of the clicked element's text):

```typescript
init({ writeKey: "write-key", host: "https://analytics.example", instruments: { clicks: false } });
```

The keys are `page`, `vitals`, `navigation`, `scroll`, `engagement`, `forms`,
`errors` and `clicks`.

### Without cookies

By default the package keeps an anonymous id, the session start and the
identified user in first-party cookies (`sk_anonymous_id`, `sk_session_started`,
`sk_user_id`). Pass `cookies: false` to keep them in memory instead:

```html
<script>
  slopkit.init({ writeKey: "write-key", cookies: false });
</script>
```

The package then reads and writes no cookies and no other browser storage,
including on `identify`. The ids last until the next full page load: client-side
navigations keep them, and a reload, a new tab or a return visit gets a new
anonymous id. Events and metrics carry `anonymousIdScope: "page"`, so counts of
distinct anonymous ids are counts of page loads, not visitors. Call `identify`
again after each load if you need `userId`.

Events also carry `context.cookieless: true`. The collector does not store the
visitor's IP address (`context.ip`) for them, locally or in the relay outbox; it
still stores the country when `COLLECTOR_COUNTRY_HEADER` is set, and the ingest
rate limit still counts requests per address in memory. This needs a collector
that knows the marker: an older one accepts the events and stores the address.
Page URLs, referrers, the user agent and the text of clicked elements are
recorded as usual, so turn off `clicks` if that text can name a person.

Cookies from an earlier version or setting are ignored, not deleted. They expire
on their own, `sk_anonymous_id` and `sk_user_id` a year after they were written.

Install from the GitLab npm registry (`slopkit/analytics`):

```
@slopkit:registry=https://gitlab.techtailors.net/api/v4/projects/slopkit%2Fanalytics/packages/npm/
```

```bash
npm i @slopkit/analytics
```

A 200 body is `{"success":true}`.

## Ingest limits

The write key is public in browser SDKs, so ingest is rate-limited per key and per client source. Both limits are on by default.

| Variable | Default | Meaning |
| --- | --- | --- |
| `COLLECTOR_RATE_LIMIT_PER_KEY` | `100` | requests per second per write key, burst 200 |
| `COLLECTOR_RATE_LIMIT_PER_SOURCE` | `50` | requests per second per client address, burst 100 |

`0` disables a limit. A request over a limit gets `429`, a plain-text body, and a `retry-after` header in seconds. The check runs before the collector reads the body, so a `429` writes nothing and never reaches a checkpoint.

The source bucket uses the same client address as visitor stamping: the socket address by default, and with `COLLECTOR_TRUST_PROXY` set the address in `COLLECTOR_CLIENT_IP_HEADER` (default `x-forwarded-for`, last entry when it is a list; the hosted collector sets `cf-connecting-ip`). Leave proxy trust off unless the collector sits behind an ingress you control; trusting the header without one lets any client choose its own bucket.

The defaults are a starting point, not load-tested numbers. Raise them if real traffic is throttled.

After ingest, refresh caches. This returns HTTP 202 with an empty body and refreshes in the background; notifications that arrive while a refresh runs fold into the next pass. The collector also POSTs the writer instance and root URLs from `COLLECTOR_PANEL_NOTIFY_URLS` when a request resolves at least one row, including a deduplicated retry, with `X-Internal-Token` set to `COLLECTOR_PANEL_INTERNAL_TOKEN` when configured. Every path under `/internal/` requires that header to match `PANEL_INTERNAL_TOKEN`, compared in constant time; a missing, empty, or wrong token returns 401 with body `unauthorized` before any work runs. `/health` stays open.

```bash
curl -sS -X POST http://127.0.0.1:7411/internal/notify \
  -H 'X-Internal-Token: panel-token'
```

Gawk providers use `GET /ws/events` instead. It requires
`Authorization: Bearer <COLLECTOR_QUACK_TOKENS value>` (an unknown token gets
401) and answers with `text/event-stream`. An ingest that inserts rows sends one
`ChangeEvent {instance, tables, seq}` frame for the token's instance; a retried
batch whose rows all dedupe inserts nothing and sends no frame. `tables` names
every stored table that took rows in that ingest, so a `/v1/logs` request that
carries function coverage lists both `otel_logs` and `function_coverage`;
recopy each table in the list. A `root` token receives frames from every
instance.

`Last-Event-ID: <seq>` replays the events this collector process still retains
above that sequence (the newest 1024). The sequence is per instance and the
1024-event backlog is shared, so a `root` consumer that resumes with a sequence
from one instance can skip another instance's lower numbers. Replay is reliable
only on a single-instance token. The sequence lives in `collector_change_seq`,
so it continues across a collector restart, but events older than a restart are
not replayed. Keep-alive comments every 15s keep a quiet connection open. Quack
stays on `:9494` (`quackUri` in the gawk provider config); `/ws/events` is on
the collector's HTTP port.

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
