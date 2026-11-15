# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Fixed the panel crashing on every boot once an instance had more than 30,000 events. The collector and the panel no longer let DuckDB shred VARIANT row groups.
- Fixed the panel keeping the process alive after a failed boot and answering HTTP 500 with the same error. It now logs `panel boot failed:` and exits with status 1 so the supervisor starts a clean process.
- Fixed a transient panel repo sync failure taking the panel down. The panel logs `panel repo sync failed` and serves the checkout already on disk until the next pull.

[Unreleased]: https://gitlab.techtailors.net/slopkit/analytics/-/commits/main
