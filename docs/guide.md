# Analytics guide

Local collector (Segment-shaped HTTP + OTLP JSON into DuckDB) and a panel, [gawk](https://gawk.slopkit.dev), that reads it and serves dashboards from a git repo.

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

## Share a collector

Several products can send to one collector. Each has a write key, which stamps its rows with the product's instance name:

```bash
export COLLECTOR_INSTANCE=root
export COLLECTOR_QUACK_TOKENS=root:tok_root
export COLLECTOR_WRITE_KEYS=roast:sk_roast,hurl:sk_hurl,slopkit:sk_slopkit
```

A panel repo picks its product with `schema` in `config.yaml`:

```yaml
providers:
  - type: analytics
    instance: roast
    schema: roast
    providerUri: http://collector.example
    quackUri: quack:collector.example:9494
    tokenRef: RAT_QUACK_TOKEN
```

Without `schema` the panel shows the rows of every product.

Quack accepts one token, the one of `COLLECTOR_INSTANCE`. It opens the whole database, so `schema` decides what a panel shows and does not keep products secret from each other: give the token only to panels that may read everything. Make `root` the default instance, as above. The change stream sends a token only the changes of its own instance, and `root` gets all of them. With another default instance, the panels of the other products see new rows on gawk's next full pass, a minute later at most by default.

## Host a panel

A panel repo is `config.yaml`, `pages/`, `queries/`, `catalog/` and, with a page build, `components/`. Start a hosted one from [gawk-template](https://gitlab.techtailors.net/slopkit/gawk-template), which has the image and the deployment, and copy those files into it. Run it where it reaches the collector's Quack port; Quack does not pass through an HTTP proxy. Turn `catalog.promote` off in `config.yaml` if people you do not trust can open the panel.

## Use it

1. Open http://127.0.0.1:7411/p/infer.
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

4. Infer lists both within a few seconds. Promote an event to give its properties types in the view `ev_<name>`.
5. Open http://127.0.0.1:7411/p/events and http://127.0.0.1:7411/p/metrics.

`GET /cache/index.json` lists the results gawk keeps. `GET /api/cache/<name>` returns the rows of one, up to 32 MiB and 500,000 rows.
