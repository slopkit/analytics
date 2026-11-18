# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Added `GET /ws/events` to the collector: a `text/event-stream` change stream of `ChangeEvent {instance, tables, seq}` frames after an ingest that inserts rows, with `Last-Event-ID` replay over the newest 1024 events per instance and a per-instance sequence in `collector_change_seq` that survives a restart.

### Changed

- Changed `POST /internal/notify` to answer HTTP 202 at once and run one coalesced refresh in the background, so a burst of ingest batches no longer starts a refresh per batch.

### Fixed

- Fixed the panel dropping a refresh notification that arrived as the previous refresh was finishing, which left caches stale until the next ingest batch.
- Fixed the panel dropping its collector attach during a cache refresh, which stopped `/api/infer` and `/api/cache/*` from answering until the panel restarted.
- Fixed `/api/infer` reading one row per event into memory on every page load; it now returns counts aggregated in DuckDB.

[Unreleased]: https://gitlab.techtailors.net/slopkit/analytics/-/commits/main
