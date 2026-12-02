# Function Coverage and profiles

Fixed-schema signals from Stalker Sensors. See the [ADR](adr/2026-12-02-coverage-profile-tables-adr.md) for why they are not events, metrics or logs.

## `function_coverage`

One row per executed function. A file the Sensor can only report as a whole (Bun) is one row with `function_name` null and `granularity = 'script'`.

| column | meaning |
|---|---|
| `message_id` | record `messageId` + `\u001f` + index; dedup key |
| `time`, `received_at` | when the delta was taken / ingested |
| `service` | `service.name` |
| `trace_id` | trace id, when the Sensor knows one (S2 does not; the Rust Sensor does) |
| `request_key` | e.g. `hunt.scenario=signup,hunt.step=3` |
| `scenario`, `step` | the `hunt.scenario` / `hunt.step` entries of the key |
| `file`, `function_name` | source file and function (`(anonymous)` when unnamed) |
| `line`, `col`, `end_line`, `end_col` | 1-based start (and end, when known) of the function |
| `count` | executions in the window |
| `granularity` | `function` or `script` |
| `exact` | false when requests of two keys overlapped in the window |
| `language` | optional, e.g. `rust` |

### Ingest

- `POST /v1/logs`: OTLP log records with attribute `stalker.signal=function_coverage` (what Stalker S2 sends). Body `{"functions":[{name,line,column,count}]}`; attributes `stalker.request_key`, `hunt.scenario`, `hunt.step`, `code.filepath`, `stalker.coverage.granularity`, `stalker.coverage.exact`, `service.name`; `traceId` from the record.
- `POST /v1/coverage`: `{"coverage":[{"messageId"?,"time"?,"service","traceId"?,"requestKey","scenario"?,"step"?,"file","granularity"?,"exact"?,"language"?,"functions":[{"name","line","column","endLine"?,"endColumn"?,"count"}]}]}`. 32 KiB body limit.

### Read

`GET /v1/coverage?trace_id=...&request_key=...&scenario=...&step=...&service=...&file=...` (all filters optional, ANDed; same `Authorization` as ingest):

```json
{"files":[{"service":"api","file":"src/pay.rs","granularity":"function",
  "functions":[{"name":"pay","line":10,"column":1,"endLine":20,"endColumn":2,"count":3}]}]}
```

Counts are summed over all deltas that match. A file with only script granularity has an empty `functions` list.

## `profile_samples`

One row per distinct stack. `POST /v1/profiles`:

```json
{"profiles":[{"messageId":"..","time":"..","service":"api","traceId":"..","requestKey":"hunt.scenario=a,hunt.step=1",
  "sampleType":"cpu","unit":"nanoseconds","period":10000000,
  "samples":[{"frames":["memcpy","handler","main"],"value":3}]}]}
```

Columns: `message_id`, `profile_id`, `time`, `received_at`, `service`, `trace_id`, `request_key`, `scenario`, `step`, `sample_type` (default `cpu`), `unit` (default `nanoseconds`), `period`, `frames` (VARIANT list of strings, leaf first), `value`. A sample may carry its own `traceId`.
