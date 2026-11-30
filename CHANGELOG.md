# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Added `context.ip` and `context.country` to every stored event. The collector sets them from what it saw and replaces any value the client sent. `COLLECTOR_TRUST_PROXY=1` reads the address from `CF-Connecting-IP`, `X-Real-IP`, or `X-Forwarded-For`, and the country from `CF-IPCountry`, `CloudFront-Viewer-Country`, `X-Vercel-IP-Country`, or `X-Country-Code`. Without it the collector stores the socket address and no country. Only turn it on behind a proxy that sets those headers.
- Added relative imports in report pages: a page in `pages/` can import from its panel repo, for example `import { Visits } from "../components/Visits"`. Imports that leave the repo are not resolved.

### Changed

- Changed `POST /internal/notify` to answer HTTP 202 at once and run one coalesced refresh in the background, so a burst of ingest batches no longer starts a refresh per batch.

### Fixed

- Fixed the panel dropping a refresh notification that arrived as the previous refresh was finishing, which left caches stale until the next ingest batch.
- Fixed the panel dropping its collector attach during a cache refresh, which stopped `/api/infer` and `/api/cache/*` from answering until the panel restarted.
- Fixed `/api/infer` reading one row per event into memory on every page load; it now returns counts aggregated in DuckDB.

[Unreleased]: https://gitlab.techtailors.net/slopkit/analytics/-/commits/main
