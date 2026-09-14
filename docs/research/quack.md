# Quack (DuckDB client-server protocol)

Researched 2026-09-13 against DuckDB first-party docs, the announcement post, concurrency docs, and `duckdb/duckdb-quack`. Secondary write-ups were not used as sources.

This note answers whether Quack belongs in the local-collector / local-panel / upstream-relay design.

**Recommendation.** Use Quack on the read path. The collector process owns the DuckDB file and calls `quack_serve`. The panel attaches or queries over `quack:`. Do not use Quack as the product-event API, and do not use it as the local-to-global relay. That hop stays Segment-shaped HTTP with an outbox in the local DuckDB.

Quack is beta in DuckDB v1.5.3 (core extension). The protocol, function names, and defaults can still change. A production release is planned with DuckDB v2.0 in fall 2026. ([overview](https://duckdb.org/docs/current/quack/overview), [concurrency](https://duckdb.org/docs/current/connect/concurrency))

## What Quack is

Quack is DuckDB's own HTTP RPC between DuckDB instances. Both sides are DuckDB. One process serves, others attach or run remote SQL. It is not a product-analytics protocol and not an OpenTelemetry exporter.

Official homes:

- Project page: [https://duckdb.org/quack/](https://duckdb.org/quack/)
- Announcement (2026-05-12): [https://duckdb.org/2026/05/12/quack-remote-protocol.html](https://duckdb.org/2026/05/12/quack-remote-protocol.html)
- Overview: [https://duckdb.org/docs/current/quack/overview](https://duckdb.org/docs/current/quack/overview)
- Security: [https://duckdb.org/docs/current/quack/security](https://duckdb.org/docs/current/quack/security)
- Extension repo: [https://github.com/duckdb/duckdb-quack](https://github.com/duckdb/duckdb-quack)

The announcement names the exact pain this project has: insert telemetry from one process while another process queries the same tables for a dashboard. In-process DuckDB cannot share a writable file across processes. File locks and in-memory catalog state block it. Quack is the official answer. ([announcement, Background](https://duckdb.org/2026/05/12/quack-remote-protocol.html), [concurrency](https://duckdb.org/docs/current/connect/concurrency))

## How it works

- HTTP (or HTTPS behind a reverse proxy). Default listen is localhost only, port `9494`. URI scheme `quack:host[:port]`.
- Client-driven request/response. The server never pushes. There is no replication stream.
- Payload MIME type `application/duckdb`, same serialization as the WAL. Not Arrow, not JSON rows.
- One round trip per query after handshake. Large results stream with follow-up `FETCH`.
- Server: `CALL quack_serve('quack:localhost', token := '...');`
- Client: `ATTACH 'quack:localhost' AS remote (TOKEN '...')` or `FROM quack_query('quack:localhost', 'SELECT …', token := '...')`.
- DuckDB-Wasm can speak Quack over HTTP, so a browser can attach to a server-side DuckDB. ([overview](https://duckdb.org/docs/current/quack/overview), [announcement, HTTP-Based](https://duckdb.org/2026/05/12/quack-remote-protocol.html))

`quack_serve` exposes everything the serving session can see: in-memory tables, attached files, schemas. Clients can run DDL and DML on an attached catalog unless you replace the authorization hook. ([overview](https://duckdb.org/docs/current/quack/overview), [security](https://duckdb.org/docs/current/quack/security))

## Fit for this system

| Job | Use Quack? | Why |
| --- | --- | --- |
| Collector writes events into DuckDB | No (in-process) | The collector already holds the connection. Extra hop adds nothing. |
| Panel reads the same DuckDB as a separate process | **Yes** | This is the problem Quack solves. File sharing does not. |
| Browser dashboard against the local collector | **Yes, later** | Wasm can speak Quack. Treat as v2. We already hit Wasm load issues in ducktable. |
| Apps ingest events (`track` / OTLP) | **No** | That is the Segment-like / OTLP API. Quack would skip validation, `messageId`, identity. |
| Local collector → our global collector | **No** | Client-pull only. No replication. Attaching a user's whole DB to the mothership is the wrong grain and the wrong trust model. |
| Global collector → our panel | **Yes** | Same split as local: one writer process, panel attaches. |

### Why not relay over Quack

1. Quack does not push. The global side would have to poll or keep an `ATTACH` open against every laptop. That is backwards and will not work when the laptop is offline or behind NAT.
2. A Quack server is full SQL on the serving session. Relaying by attach copies the database surface, not "these `track` events the user agreed to send."
3. The announcement lists a replication protocol as future work, not as something that exists. ([announcement, Next Steps](https://duckdb.org/2026/05/12/quack-remote-protocol.html))

Relay stays an outbox table in the local DuckDB. The collector POSTs Segment batches to the upstream `/v1/batch`. Dedup on `messageId`.

## Security constraints we must keep

From [Quack security](https://duckdb.org/docs/current/quack/security):

- Default bind is localhost. Non-local bind needs `allow_other_hostname => true`.
- No TLS in the server. TLS is the reverse proxy's job. Do not put Quack on the public internet bare.
- Default auth is a shared token. Fine for a local collector talking to a local panel.
- Default **authorization allows every query**. The panel must not get that default. Use a real read-only policy, or attach read-only. Their sample `WITH … INSERT` regex is not enough. They say so themselves.

On the user's machine, bind Quack to localhost and hand the panel a token. On the global collector, bind localhost and put the panel (or an internal proxy) in front. Never make the user's Quack port reachable from our infra.

## Performance

Official FAQ: a few thousand writes per second on 8 CPU / 32 GB. The announcement's small-write bench peaked around 5,500 tx/s at 8 threads, then hit a DuckDB concurrent-insert limit. Bulk reads are fast (60M TPC-H lineitem rows in ~5s in their setup). ([quack FAQ](https://duckdb.org/quack/), [announcement, Benchmarks](https://duckdb.org/2026/05/12/quack-remote-protocol.html))

Local ingest plus a dashboard is well inside that. A busy global collector should batch inserts (Appender / multi-row `INSERT`), not one transaction per event over Quack. Ingest should stay in-process on the collector anyway.

## Beta risk

- Core extension, still experimental. Repo README says file issues on `duckdb/duckdb-quack`. ([repo](https://github.com/duckdb/duckdb-quack))
- Known sharp edge: attached transactions do not always forward unless a DDL statement appears in the transaction. ([issue 173](https://github.com/duckdb/duckdb-quack/issues/173))
- Production target is DuckDB v2.0, fall 2026. ([concurrency](https://duckdb.org/docs/current/connect/concurrency), [announcement](https://duckdb.org/2026/05/12/quack-remote-protocol.html))

Acceptable if we isolate Quack behind our collector/panel and keep the event schema in tables we control. Pin a DuckDB version. Do not let apps depend on Quack wire details.

## What we already know from ducktable

`ducktable` talks to Quack from the browser with `@quack-protocol/sdk` (`QuackClient.connect`), not by loading the Wasm extension. The transcript for that work recorded Wasm `ATTACH` failing with `Unrecognized storage type 'quack'`.

For this panel, prefer one of:

1. Panel process embeds DuckDB, `ATTACH 'quack:localhost'`. Native, matches the docs.
2. Panel HTTP backend uses the same, or `@quack-protocol/sdk` if we stay in JS.

Leave in-browser Wasm ATTACH until the extension load path is boring.

## Suggested split

```
apps  -- Segment / OTLP HTTP -->  collector (DuckDB file, quack_serve :9494)
                                      |                          |
                                      | outbox /v1/batch         | quack: (read-only token)
                                      v                          v
                              upstream collector              panel
                              (same binary, its DuckDB,
                               quack_serve for our panel)
```

Collector is the only writer. Panel never opens the `.duckdb` file. Apps never speak Quack.

## Appender vs Quack

These are not alternatives. They sit on different sides of the collector.

The [Appender](https://duckdb.org/docs/current/data/appender) is an in-process bulk-insert API. It is tied to one connection and one table. Rows sit in a cache until flush or close. They are not visible to queries until then. Default commit size is 204,800 rows. A `PRIMARY KEY` or `UNIQUE` violation fails the whole flush and inserts nothing. Official clients: C, C++, Go, Java, Julia, Node.js, Rust.

Quack is how another process talks to that same DuckDB. There is no remote Appender. A Quack client sends SQL (`INSERT`, `SELECT`). Concurrency docs say appends never conflict across threads in one process. Across processes you still need Quack. ([concurrency](https://duckdb.org/docs/current/connect/concurrency))

| Job | Tool |
| --- | --- |
| Collector persists a batch of accepted events | Appender, in-process |
| Panel reads while the collector writes | Quack |
| Apps send `track` / OTLP | HTTP into the collector, then Appender |
| Uplink | Outbox rows via Appender, then Segment POST |

Do not wait for the default 204,800-row commit if local dashboards should be live. Flush on a short timer or on each HTTP batch. Do not put `UNIQUE (message_id)` on the hot append path if a single duplicate can discard a whole batch. Dedup in the collector before append, or accept duplicates and fold them at query time.

## Sources

- [Quack project page](https://duckdb.org/quack/)
- [Quack announcement](https://duckdb.org/2026/05/12/quack-remote-protocol.html)
- [Quack overview](https://duckdb.org/docs/current/quack/overview)
- [Quack security](https://duckdb.org/docs/current/quack/security)
- [DuckDB concurrency](https://duckdb.org/docs/current/connect/concurrency)
- [duckdb/duckdb-quack](https://github.com/duckdb/duckdb-quack)
- [Quack issue 173, transaction forwarding](https://github.com/duckdb/duckdb-quack/issues/173)
