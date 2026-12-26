# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Added `cookies: false` to the web SDK's `init`. It reads and writes no cookies or other browser storage: the anonymous id, session and identified user live in memory until the next full page load, and events and metrics carry `anonymousIdScope: "page"`. Cookies are still used by default, and cookies already set are ignored, not deleted. See [USAGE.md](USAGE.md#without-cookies).
- Events sent with `cookies: false` carry `context.cookieless: true`, and the collector stores no `context.ip` for them, in the events table or the relay outbox. `context.country` is still stored. The marker travels with a relayed event, so an upstream collector of this version stores no address either. A collector older than this one accepts these events but still stamps the address.
- Added anonymous command telemetry to `rat`, with `rat analytics [on|off]`. It sends the command name, exit code, duration, version, OS and architecture, never arguments or collected data. `DO_NOT_TRACK=1` turns it off too.
- Added command telemetry for command-line tools: `@slopkit/analytics/cli` and the Rust crate's `cli` feature. A tool wraps its command in `run` and sends one `cli.command.completed` event with its product name, command path, exit code and duration, plus `<product>.cli.command_count` and `<product>.cli.duration_ms`. Each tool keeps an anonymous installation id and an `analytics [on|off]` setting of its own; `DO_NOT_TRACK=1` and `SLOPKIT_ANALYTICS=off` turn every tool off. See [USAGE.md](USAGE.md#command-line-tools).
- Added `context.browser` to web SDK events: the browser's own Client Hints brands (so Edge, Opera, Brave and Samsung Internet are not reported as Chrome), `mobile` and `platform`, plus `brave`, `touch` points (an iPad that sends a Mac user agent has touch), `webdriver` for automation, `standalone` for installed apps, and `dark` for the colour scheme. The user agent string is still sent and still parsed by the panel, so the SDK carries no parser. The change adds about 300 bytes gzipped (5.2 KB to 5.5 KB).
- Added `context.ip` and `context.country` to every stored event. The collector sets them from what it saw and replaces any value the client sent. By default it stores the socket address and no country. `COLLECTOR_TRUST_PROXY=1` reads the address from `COLLECTOR_CLIENT_IP_HEADER` (default `X-Forwarded-For`, last entry) and the country from `COLLECTOR_COUNTRY_HEADER` (default none). Name only headers that a proxy you control sets, because any caller can send them otherwise. The hosted collector uses `CF-Connecting-IP` and `CF-IPCountry`, and `COLLECTOR_TRUST_PROXY` comes from a CI/CD variable of the same name.
- Added relative imports in report pages: a page in `pages/` can import from its panel repo, for example `import { Visits } from "../components/Visits"`. Imports that leave the repo are not resolved.
- Added ingest rate limits per write key and per client source. A request over a limit gets `429` with `retry-after` in plain text before the collector reads the body, so it writes nothing and never reaches a checkpoint. `COLLECTOR_RATE_LIMIT_PER_KEY` defaults to 100 requests per second and `COLLECTOR_RATE_LIMIT_PER_SOURCE` to 50, each with a burst of twice the rate; `0` disables a limit. The source bucket uses the same client address as visitor stamping, so behind an ingress it follows `COLLECTOR_TRUST_PROXY` and `COLLECTOR_CLIENT_IP_HEADER`.

### Changed

- Every route under `/internal/` on the panel now requires the shared secret in `X-Internal-Token`, compared in constant time against `PANEL_INTERNAL_TOKEN`. A missing, empty, wrong, or wrong-length header gets the same generic 401 before any DuckDB, catalog, or refresh work, and an unset or empty panel token rejects every `/internal/` request while `/health` stays open. The collector sends `COLLECTOR_PANEL_INTERNAL_TOKEN` on its panel notifies when configured; `rat` and `rat panel` default both sides to `panel-token` locally.
- The Rust crate no longer pulls in aws-lc. reqwest is built with `rustls-no-provider`, and `create_analytics` installs rustls' ring provider as the process default unless the application installed one first (`ensure_crypto_provider` does it on its own). Certificates are checked by the platform verifier, as before.
- Changed `POST /internal/notify` to answer HTTP 202 at once and run one coalesced refresh in the background, so a burst of ingest batches no longer starts a refresh per batch.

### Fixed

- Fixed the web SDK counting one page view several times. Every `history.replaceState` sent a `page` event, and routers call it to save the scroll position, so three views on an Astro site were stored as eleven. A `page` event is now sent only when the address changes, query string and fragment included. Expect lower page counts from this version on; events already stored are not corrected.
- Fixed the collector logging `checkpoint failed` whenever a Quack session held a write transaction for a moment, which happened many times an hour and hid the one refusal that matters. A refused checkpoint is now retried every 5 seconds, not only after the next ingest, and is logged only once it has failed for 60 seconds or the WAL reaches 64 MiB. That warning lists the Quack sessions and their running queries, so it names what holds the checkpoint.
- Fixed the collector comparing the presented write key with a plain map lookup that stopped at the first differing byte. Keys are now compared as SHA-256 digests with `timingSafeEqual` over every configured key, and an oversized or malformed `authorization` header is a 401.
- Fixed the Rust SDK stamping events and metrics that had no `timestamp` or `time` with a date in year 57, so they fell outside every time-bounded panel query. Rows already stored that way keep the wrong date.
- Fixed a refused collector `CHECKPOINT` turning a stored ingest into a 503 that every SDK resent, which let the WAL grow without bound. Checkpoints now log the failure instead of failing the request, retry on a timer between ingests, and a starting server answers `/health` while a large WAL replays so the liveness probe does not kill the pod.
- Fixed the panel dropping a refresh notification that arrived as the previous refresh was finishing, which left caches stale until the next ingest batch.
- Fixed the panel dropping its collector attach during a cache refresh, which stopped `/api/infer` and `/api/cache/*` from answering until the panel restarted.
- Fixed `/api/infer` reading one row per event into memory on every page load; it now returns counts aggregated in DuckDB.
- Fixed a panel that was down or stuck failing every ingest. The collector awaited `POST /internal/notify` on each panel in `COLLECTOR_PANEL_NOTIFY_URLS` with no timeout, so a refused notify answered the stored batch with a 503 that every SDK resent, and a hung panel held each ingest request open. The notify now runs after the response, gives up after 2 seconds, and logs a failing panel once and again when it recovers.
- Fixed the panel crashing on every boot once an instance had more than 30,000 events. The collector and the panel no longer let DuckDB shred VARIANT row groups.
- Fixed the panel staying up after a failed boot and answering HTTP 500 with the same error. It now logs `panel boot failed:` and exits with status 1.
- Fixed a transient panel repo sync failure taking the panel down. The panel logs `panel repo sync failed` and serves the checkout already on disk until the next pull.

[Unreleased]: https://gitlab.techtailors.net/slopkit/analytics/-/commits/main
