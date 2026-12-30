# Analytics

[![AI:X, written by AI](https://img.shields.io/badge/AI-EXECUTE-grey?style=flat&logoSize=auto&labelColor=13171f)](https://wito.dev/blog/my-ai-philosophy)

Analytics collects product events and metrics into a local DuckDB store. [Gawk](https://gawk.slopkit.dev) serves dashboards over them from a repo of pages and named SQL.

[![Analytics: events, commands and metrics in one place](https://rat.slopkit.dev/og-image.png)](https://rat.slopkit.dev/)

It runs as two processes. `rat`, the collector, accepts Segment-shaped events over HTTP and OTLP JSON metrics, and is the only writer of the store. The panel is gawk: it reads the store and serves the pages of a panel repo. `rat init` makes such a repo with pages for the events, the metrics and infer, and you add your own.

## Install

The script installs `rat` to `~/.local/bin/rat` on Linux (x86_64, arm64) or macOS (arm64, x86_64). On Linux x86_64 it also downloads gawk to `~/.local/share/rat/gawk`; gawk has no build for other systems, so `rat panel` works there only.

```console
$ curl -fsSL https://rat.slopkit.dev/install.sh | bash
```

## Run it locally

In an empty directory, make a panel repo, then start the collector and the panel in two terminals:

```console
$ rat init
$ rat
collector listening on http://127.0.0.1:7410
```

```console
$ rat panel
gawk: attached 1/1 instance(s), cached 8 query(ies) (0 error(s)) into /home/you/panel/data/cache, listening on http://127.0.0.1:7411
```

Send an event:

```console
$ curl -sS -X POST http://127.0.0.1:7410/v1/track \
    -H 'content-type: application/json' \
    -d '{"type":"track","event":"Signed Up","userId":"u1","properties":{"plan":"pro"}}'
```

Open `http://127.0.0.1:7411/p/infer`: the events table lists `Signed Up`.

## Documentation

- [Get started](https://rat.slopkit.dev/start/): install and a first event.
- [How it works](https://rat.slopkit.dev/how/): instances, relay and panel repos.
- [USAGE.md](USAGE.md): sending events and metrics, the relay, and the panel repo.
- [docs/guide.md](docs/guide.md): shared collectors and hosted panels.
- [CONTEXT.md](CONTEXT.md): the vocabulary.

## Telemetry

`rat` sends one anonymous event per command to the hosted SlopKit collector: an installation ID, the command name (`collector`, `panel`, `init`), exit code, duration, version, OS and architecture, and whether it ran in CI. It never sends arguments, paths, events you collect, environment variables or tokens. The collector and the panel record once when they start serving. Gawk has [telemetry of its own](https://gawk.slopkit.dev/docs/); `rat panel` turns it off when rat's is off. The first run prints a notice.

Turn it off with `rat analytics off`, `DO_NOT_TRACK=1` or `SLOPKIT_ANALYTICS=off`.

## Status

Pre-alpha.

## License

[EUPL-1.2](LICENSE)
