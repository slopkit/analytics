# Analytics event collection standards

Researched 2026-09-13 against official specs, first-party docs, CNCF, W3C, and project GitHub repos. Blog recaps were not used as sources.

This note answers one design question. What should a new product-analytics system speak on the wire, and what should it leave to storage and query?

**Recommendation.** Implement the Segment Spec as the collection protocol (`identify`, `track`, `page`/`screen`, `group`, `alias`). Store raw events. Compute unique users and percentiles at query time. Use OpenTelemetry GenAI only for LLM-call traces inside an agent run, not as the product-event API.

There is no single open standard that covers product analytics from client SDK through unique-user counts and p50/p99. That split is normal. Collection protocols carry identity and event names. Warehouses keep the rows. Query engines compute `uniq` and quantiles.

## Fit for this product

The system needs behaviour events, operation timings (p50/p70/max/median), unique users, activity counts, slopkit agent popularity, and agent pull/run counts.

| Need | Collection job | Query job |
| --- | --- | --- |
| Behaviour tracking | `track` with a name and properties | Counts, funnels, retention |
| Operation timings | A numeric duration on the event (for example `duration_ms`) | `quantile` / `max` / `median` |
| Unique users | `userId` plus `anonymousId` | `uniq` / `uniqExact` |
| Activity / monitoring | Same events, plus maybe OTel metrics for infra SLOs | Time-bucketed counts |
| Agent popularity (slopkit) | `track` like `Agent Pulled` / `Agent Run` with `agent_id` | `count` grouped by agent |
| Agent pulls and runs | Those same events, not GenAI spans | Daily / weekly totals |

Percentiles and unique-user math are not part of any collection spec reviewed here. Segment, Snowplow, CloudEvents, Activity Streams, and GA Measurement Protocol all stop at the event. OpenTelemetry Metrics can pre-aggregate histograms, which is the wrong grain for product questions that later need new breakdowns.

## Is there one end-to-end open standard?

No.

The usual split is:

1. **Collection protocol.** How a client names an event, identifies a user, and POSTs a JSON body. De-facto winner is the Segment Spec. Snowplow Tracker Protocol is the schema-first alternative.
2. **Transport envelope (optional).** CloudEvents can wrap that body for routers and brokers. It does not define product fields.
3. **Storage.** An append-only event table (ClickHouse, warehouse, object store). Not standardized.
4. **Query / serving.** Unique users, percentiles, funnels, popularity. Query-layer concern. ClickHouse documents this as `uniq*` and `quantile*` functions, with optional pre-aggregated `AggregateFunction` states.

Standards bodies have not published a product-analytics collection spec that also defines p50 or distinct users. W3C Activity Streams 2.0 is a social-web activity model. CNCF CloudEvents is metadata for routing. CNCF OpenTelemetry is traces, metrics, and logs.

## Percentiles and unique users

This is a query-layer concern. No collection protocol reviewed here defines p50, p70, p99, max, or median as part of the event.

**Raw events plus query-time aggregation** is the product-analytics default. You keep every `Agent Run` with `duration_ms` and `userId`, then ask new questions later (p70 by agent, by week, by plan). ClickHouse documents this directly:

- `quantile(level)(expr)` approximates a quantile. Default level `0.5` is the median. Alias `median`. ([ClickHouse `quantile`](https://clickhouse.com/docs/reference/functions/aggregate-functions/quantile))
- `quantileTDigest(level)(expr)` uses t-digest. Alias `medianTDigest`. Better state-size/precision than `quantile`. ([ClickHouse `quantileTDigest`](https://clickhouse.com/docs/reference/functions/aggregate-functions/quantileTDigest))
- `quantilesTDigest(0.5, 0.7, 0.99)(expr)` computes several levels in one pass. ([ClickHouse `quantilesTDigest`](https://clickhouse.com/docs/reference/functions/aggregate-functions/quantilesTDigest))
- `quantileExact` exists when you need an exact quantile rather than a sample. ([ClickHouse `quantile`](https://clickhouse.com/docs/reference/functions/aggregate-functions/quantile) points at it)
- `uniq(x)` approximates distinct values. `uniqExact(x)` is exact and uses more memory. `COUNT(DISTINCT ...)` defaults to `uniqExact`. ([ClickHouse `uniq`](https://clickhouse.com/docs/reference/functions/aggregate-functions/uniq), [`uniqExact`](https://clickhouse.com/docs/reference/functions/aggregate-functions/uniqExact), [`count`](https://clickhouse.com/docs/reference/functions/aggregate-functions/count))

**Pre-aggregation** is optional, not a collection standard. ClickHouse can store intermediate states in `AggregateFunction` columns (`quantileTDigestState`, `uniqState`) and merge them later. That is a warehouse optimization. You still lose the ability to slice by a property you did not group on. ([ClickHouse `AggregateFunction`](https://clickhouse.com/docs/reference/data-types/aggregatefunction))

**OpenTelemetry Metrics** is the other pre-aggregation path. A Histogram point carries count, sum, optional min/max, and optional buckets. Backends estimate φ-quantiles from buckets. Exact p70 is not in the point. Summary points can carry quantiles, but the spec says they cannot always be merged and are "not recommended for new applications". ([OTel Metrics data model](https://opentelemetry.io/docs/specs/otel/metrics/data-model/))

For product timings, send the raw duration. Compute p50/p70/max/median in SQL. Use OTel histograms only for ops SLOs where approximate latency is enough and you will not re-slice by arbitrary event properties.

---

## 1. Segment Spec / Analytics.js

**Official URLs**

- Spec overview: [https://segment.com/docs/connections/spec/](https://segment.com/docs/connections/spec/) (also [Twilio mirror](https://www.twilio.com/docs/segment/connections/spec))
- Common fields: [https://segment.com/docs/connections/spec/common/](https://segment.com/docs/connections/spec/common/)
- Identify: [https://segment.com/docs/connections/spec/identify/](https://segment.com/docs/connections/spec/identify/)
- Track: [https://segment.com/docs/connections/spec/track/](https://segment.com/docs/connections/spec/track/)
- HTTP API: [https://segment.com/docs/connections/sources/catalog/libraries/server/http-api/](https://segment.com/docs/connections/sources/catalog/libraries/server/http-api/)
- Analytics.js: [https://segment.com/docs/libraries/analytics.js/](https://segment.com/docs/libraries/analytics.js/)
- AI Copilot industry events: [https://www.twilio.com/docs/segment/connections/spec/copilot](https://www.twilio.com/docs/segment/connections/spec/copilot)
- Client source: [https://github.com/segmentio/analytics-next](https://github.com/segmentio/analytics-next)

**What it standardizes**

Six call types, shared identity and timestamps, and a small set of reserved names. It does not standardize warehouse tables or reports.

| Call | Meaning (from the spec) |
| --- | --- |
| `identify` | Who is the customer? `userId` and `traits` |
| `track` | What are they doing? `event` name and `properties` |
| `page` | What web page are they on? |
| `screen` | What app screen are they on? |
| `group` | What account or organization are they part of? |
| `alias` | What was their past identity? |

Every call shares common fields: `userId` or `anonymousId` (one required), `context`, `integrations`, `messageId`, `timestamp` / `sentAt` / `receivedAt`, `type`, `version`. ([Common fields](https://segment.com/docs/connections/spec/common/))

`track` adds a required `event` string and optional `properties`. Reserved properties include `revenue`, `currency`, and `value`. Event names are otherwise free-form. Segment recommends human-readable names and publishes reserved semantic events for some destinations. ([Track](https://segment.com/docs/connections/spec/track/))

`identify` records traits (`email`, `name`, `plan`, …). Reserved trait names exist. `userId` should be a stable database id, not an email. ([Identify](https://segment.com/docs/connections/spec/identify/))

The HTTP Tracking API accepts those payloads at `/v1/track`, `/v1/identify`, and related paths. ([HTTP API](https://segment.com/docs/connections/sources/catalog/libraries/server/http-api/))

The Spec has a third layer of industry event names (Mobile, E-Commerce, Video, B2B SaaS, AI Copilot). Those are recommended names, not a schema registry. ([Spec overview](https://segment.com/docs/connections/spec/))

**What it does not cover**

- Percentiles, histograms, or any timing aggregation
- How to compute unique users (it only carries `userId` / `anonymousId`)
- JSON Schema validation of custom properties
- Storage layout or query language

**Fit:** good. This is the de-facto product-event API. Identity, behaviour events, and group/account context map cleanly onto unique users, activity, and slopkit pull/run counts. Put `duration_ms` in `properties` and compute quantiles later.

**License / openness.** The Spec is Twilio/Segment product documentation, not an OSI-licensed standard and not a standards-body spec. Analytics.js (`@segment/analytics-next`) is MIT. ([analytics-next](https://github.com/segmentio/analytics-next/), [LICENSE](https://cdn.jsdelivr.net/npm/@segment/analytics-next@1.84.1/LICENSE.MD))

**Clients.** Official libraries for browser, Node, iOS, Android, and a public HTTP API. RudderStack, Jitsu, and PostHog implement the same call shapes (see section 5).

---

## 2. Snowplow Tracker Protocol and Iglu

**Official URLs**

- Tracker HTTP examples: [https://docs.snowplow.io/docs/events/http-requests/](https://docs.snowplow.io/docs/events/http-requests/)
- Atomic / canonical fields (the protocol): [https://docs.snowplow.io/docs/fundamentals/canonical-event/](https://docs.snowplow.io/docs/fundamentals/canonical-event/)
- Schemas and Iglu: [https://docs.snowplow.io/docs/fundamentals/schemas/](https://docs.snowplow.io/docs/fundamentals/schemas/)
- Custom / self-describing events: [https://docs.snowplow.io/docs/events/custom-events/](https://docs.snowplow.io/docs/events/custom-events/)
- Iglu project: [https://github.com/snowplow/iglu](https://github.com/snowplow/iglu)
- Iglu Central: [https://github.com/snowplow/iglu-central](https://github.com/snowplow/iglu-central) / [https://iglucentral.com/](https://iglucentral.com/)

**What it standardizes**

A collector HTTP protocol plus a schema registry.

Trackers POST to `/com.snowplowanalytics.snowplow/tp2` with a `payload_data` self-describing JSON. Each event uses short keys (`e` event type, `eid` UUID, `duid` domain user id, `sid` session id, `ue_px` / `ue_pr` for self-describing event data). The docs call any payload that conforms to this protocol a valid Snowplow event, from an official SDK or a custom client. The protocol defines 131 fields, 89 in use. ([HTTP requests](https://docs.snowplow.io/docs/events/http-requests/), [canonical event](https://docs.snowplow.io/docs/fundamentals/canonical-event/))

Custom behaviour uses self-describing events. The payload wraps `{ schema: "iglu:vendor/name/jsonschema/1-0-0", data: { ... } }`. Iglu is the schema repository. URIs use the `iglu:` protocol. The pipeline validates each event against its schema and parks failures separately. ([Schemas](https://docs.snowplow.io/docs/fundamentals/schemas/))

Entities (contexts) attach extra typed objects to any event. Structured events exist as a legacy five-field format. Snowplow tells you not to use them for new work. ([Custom events](https://docs.snowplow.io/docs/events/custom-events/))

**What it does not cover**

- Percentiles or unique-user algorithms (those are warehouse queries on `atomic.events`)
- A CDP-style `identify` / `alias` call. Identity is fields on the event (`user_id`, domain userid, session)

**Fit:** partial to good if you want schema-first validation on day one. Heavier than Segment for a new collector. Worse ecosystem overlap with PostHog / RudderStack / Jitsu. Better if you already run Snowplow.

**License / openness.** Iglu and Iglu Central are Apache-2.0. Official Java and Python trackers are Apache-2.0. ([iglu LICENSE](https://github.com/snowplow/iglu/blob/master/LICENSE), [iglu-central](https://github.com/snowplow/iglu-central/), [Java tracker](https://github.com/snowplow/snowplow-java-tracker), [Python tracker](https://github.com/snowplow/snowplow-python-tracker))

**Clients.** Official trackers for web, mobile, Java, Python, and others. You can also POST the protocol yourself.

---

## 3. OpenTelemetry (traces, metrics, logs) and GenAI conventions

**Official URLs**

- Observability primer: [https://opentelemetry.io/docs/concepts/observability-primer/](https://opentelemetry.io/docs/concepts/observability-primer/)
- Specification: [https://github.com/open-telemetry/opentelemetry-specification](https://github.com/open-telemetry/opentelemetry-specification) / [https://opentelemetry.io/docs/specs/otel/](https://opentelemetry.io/docs/specs/otel/)
- Metrics data model: [https://opentelemetry.io/docs/specs/otel/metrics/data-model/](https://opentelemetry.io/docs/specs/otel/metrics/data-model/)
- Metrics API (Histogram): [https://opentelemetry.io/docs/specs/otel/metrics/api/](https://opentelemetry.io/docs/specs/otel/metrics/api/)
- End-user attributes: [https://opentelemetry.io/docs/specs/semconv/registry/attributes/enduser/](https://opentelemetry.io/docs/specs/semconv/registry/attributes/enduser/)
- User attributes: [https://opentelemetry.io/docs/specs/semconv/registry/attributes/user/](https://opentelemetry.io/docs/specs/semconv/registry/attributes/user/)
- GenAI conventions (moved): [https://opentelemetry.io/docs/specs/semconv/gen-ai](https://opentelemetry.io/docs/specs/semconv/gen-ai) → [https://github.com/open-telemetry/semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai)
- GenAI attribute registry (legacy pointer): [https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/)

**What it standardizes**

Signals and a wire protocol (OTLP), not product-event names.

- A **trace** is one request’s path through services. A **span** is one unit of work with timestamps and attributes. ([Primer](https://opentelemetry.io/docs/concepts/observability-primer/))
- A **metric** is an aggregation over time (counters, histograms). Histograms store count, sum, optional min/max, and buckets. They do not store exact percentiles. ([Metrics data model](https://opentelemetry.io/docs/specs/otel/metrics/data-model/))
- A **log** is a timestamped message, optionally correlated to a span.

Identity is optional span attributes (`enduser.id`, `enduser.pseudo.id`, `user.id`). There is no `identify` / `alias` merge model and no reserved product-event catalogue. ([Enduser](https://opentelemetry.io/docs/specs/semconv/registry/attributes/enduser/), [User](https://opentelemetry.io/docs/specs/semconv/registry/attributes/user/))

GenAI conventions (now in their own repo, still marked Development in the registry snapshot) name LLM operations (`gen_ai.operation.name` = `chat`, `invoke_agent`, …), provider, model, token counts, finish reasons, and optional message content. That is observability of model calls. It is not "Agent Pulled from slopkit". ([GenAI move notice](https://opentelemetry.io/docs/specs/semconv/gen-ai), [attribute registry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/))

**Good for vs product analytics**

| Good | Poor |
| --- | --- |
| Latency of one LLM call or HTTP handler | Funnel of `Signed Up` → `Agent Pulled` |
| Token usage, error rate, trace trees | Unique users over 90 days with alias merge |
| Approximate p99 from histograms | Exact p70 by agent and plan after the fact |
| Correlating a product event to a backend trace (`trace_id`) | A tracking plan analysts can read |

**Fit:** poor as the product-event protocol. Partial as a sibling pipeline for agent-run internals (tokens, model latency, tool spans). Do not replace `track` with spans.

**License / openness.** Apache-2.0, CNCF. ([community README](https://github.com/open-telemetry/community), [specification LICENSE](https://github.com/open-telemetry/opentelemetry-specification/blob/main/LICENSE))

**Clients.** Official SDKs in all major languages, plus a collector. Widest client set of anything here, aimed at observability backends.

---

## 4. CloudEvents (CNCF)

**Official URLs**

- Project: [https://cloudevents.io/](https://cloudevents.io/)
- Spec v1.0.2: [https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md)
- JSON format: [https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/formats/json-format.md](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/formats/json-format.md)
- CNCF graduation: [https://www.cncf.io/announcements/2024/01/25/cloud-native-computing-foundation-announces-the-graduation-of-cloudevents/](https://www.cncf.io/announcements/2024/01/25/cloud-native-computing-foundation-announces-the-graduation-of-cloudevents/)

**What it standardizes**

An envelope. Required context attributes are `id`, `source`, `specversion`, and `type`. Optional attributes include `datacontenttype`, `dataschema`, `subject`, `time`. `data` is "domain-specific information about the occurrence" and is opaque to the spec. Routers are supposed to inspect context without deserializing data. ([CloudEvents 1.0.2](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md))

JSON media type is `application/cloudevents+json`. Batch is `application/cloudevents-batch+json`. ([JSON format](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/formats/json-format.md))

CNCF describes the project as "standardizing common eventing metadata and their location". Graduated 2024-01-25. ([CNCF project page](https://www.cncf.io/projects/cloudevents/), [graduation announcement](https://www.cncf.io/announcements/2024/01/25/cloud-native-computing-foundation-announces-the-graduation-of-cloudevents/))

**Fit:** poor as a product-analytics schema. Partial as a transport wrapper if you already speak CloudEvents on a bus. Put a Segment-shaped body in `data`. Do not invent product meaning in `type` alone.

**License / openness.** Apache-2.0, CNCF Graduated. ([spec LICENSE](https://github.com/cloudevents/spec/blob/main/LICENSE))

**Clients.** Official SDKs for Go, JavaScript, Java, C#, Ruby, PHP, PowerShell, Rust, Python. ([cloudevents.io](https://cloudevents.io/))

---

## 5. PostHog, RudderStack, and Jitsu vs Segment

These are products that speak Segment’s call types. They are not a fourth standard. Compatibility is real and incomplete.

### PostHog

**Official URLs:** [https://posthog.com/docs/libraries/segment](https://posthog.com/docs/libraries/segment), [https://posthog.com/docs/api/capture](https://posthog.com/docs/api/capture), destination code [https://github.com/PostHog/posthog-segment](https://github.com/PostHog/posthog-segment)

PostHog’s Segment destination maps Page → `$pageview`, Identify → `$identify`, Track → your event name, Alias → `$create_alias`, Group → `$groupidentify` (default group type `segment_group`). Official docs say the destination supports identify, track, page, screen, group, and alias. Segment does not send a session id, so PostHog web analytics stays incomplete unless you add `$session_id`. Full PostHog features (autocapture, recordings, flags) need `posthog-js` alongside Segment. ([Segment library docs](https://posthog.com/docs/libraries/segment))

Native capture is PostHog’s own `/i/v0/e` and `/batch` API, not Segment’s `/v1/*`. ([Capture API](https://posthog.com/docs/api/capture))

**Fit:** good as a destination or as a product you ingest from. Partial if you expected a drop-in Segment HTTP server.

**License.** MIT Expat for everything outside `ee/`. ([PostHog LICENSE](https://github.com/PostHog/posthog/blob/master/LICENSE))

**Clients.** Official SDKs plus the Segment destination.

### RudderStack

**Official URL:** [https://www.rudderstack.com/docs/api/http-api/](https://www.rudderstack.com/docs/api/http-api/)

RudderStack states the HTTP API is "fully Segment-compatible". Endpoints are `POST /v1/identify`, `/v1/track`, `/v1/page`, `/v1/screen`, `/v1/group`, `/v1/alias`, `/v1/batch`. Fields match Segment (`userId`, `anonymousId`, `event`, `properties`, `traits`, `context`, `timestamp`). Migration docs say you keep existing instrumentation and swap the SDK. ([HTTP API](https://www.rudderstack.com/docs/api/http-api/), [migrate from Segment](https://www.rudderstack.com/knowledge-base/migrate-segment-rs/))

**Fit:** good as a collector that already speaks Segment. Useful if you want to accept Analytics.js payloads without Twilio.

**License.** `rudder-server` is Elastic License 2.0 (source-available, not OSI). Hosting it as a competing managed service is restricted. ([rudder-server LICENSE](https://github.com/rudderlabs/rudder-server/blob/master/LICENSE), [README](https://github.com/rudderlabs/rudder-server))

**Clients.** Official SDKs plus HTTP. API-compatible with Segment clients in practice.

### Jitsu

**Official URLs:** [https://jitsu.com/docs/sending-data/js-reference](https://jitsu.com/docs/sending-data/js-reference), [https://jitsu.com/docs/sending-data/http](https://jitsu.com/docs/sending-data/http), [https://jitsu.com/docs/migration-from-classic/what-changed](https://jitsu.com/docs/migration-from-classic/what-changed), [https://jitsu.com/features/segment-compatibility](https://jitsu.com/features/segment-compatibility)

Jitsu 2.0 uses "Segment-compatible events specifications". The JS API is based on Analytics.js (`page`, `identify`, `track`, `group`). HTTP ingest is `/api/s/{event-type}` for `page`, `track`, `identify`, `group`. `/v1/batch` is documented as compatible with Segment’s batch endpoint. Alias and screen appear commented out in Jitsu’s TypeScript interface. ([JS reference](https://jitsu.com/docs/sending-data/js-reference), [HTTP API](https://jitsu.com/docs/sending-data/http), [analytics.d.ts](https://github.com/jitsucom/jitsu/blob/newjitsu/types/protocols/analytics.d.ts))

**Fit:** good for track/identify/page/group. Partial on alias/screen.

**License.** MIT. ([jitsu LICENSE](https://github.com/jitsucom/jitsu/blob/newjitsu/LICENSE))

**Clients.** JS, React, HTTP, plus Segment-proxy webhook setup.

---

## 6. W3C Activity Streams 2.0

**Official URLs**

- Core: [https://www.w3.org/TR/activitystreams-core/](https://www.w3.org/TR/activitystreams-core/) (Recommendation, 23 May 2017)
- Vocabulary: [https://www.w3.org/TR/activitystreams-vocabulary/](https://www.w3.org/TR/activitystreams-vocabulary/)

**What it standardizes**

A JSON model for social activities. Media type `application/activity+json`. Core types include `Object`, `Link`, `Activity`, `Collection`. The vocabulary adds social verbs (`Create`, `Like`, `Follow`, `Announce`, …) and object types (`Note`, `Person`, `Image`). It is the data model under ActivityPub. ([AS2 core](https://www.w3.org/TR/activitystreams-core/), [vocabulary](https://www.w3.org/TR/activitystreams-vocabulary/))

**Fit:** poor. This is federation and social feeds, not product analytics. No `anonymousId`, no tracking-plan event names, no duration percentiles, no unique-user merge. The word "Activity" is a false friend.

**License / openness.** W3C Recommendation under the W3C Document License. ([W3C document license](https://www.w3.org/copyright/intellectual-rights/))

**Clients.** ActivityPub implementations (Mastodon and others). Not product-analytics SDKs.

---

## 7. Google Analytics Measurement Protocol

**Official URLs**

- Overview: [https://developers.google.com/analytics/devguides/collection/protocol/ga4](https://developers.google.com/analytics/devguides/collection/protocol/ga4)
- Reference: [https://developers.google.com/analytics/devguides/collection/protocol/ga4/reference](https://developers.google.com/analytics/devguides/collection/protocol/ga4/reference)
- Help: [https://support.google.com/analytics/answer/9900444](https://support.google.com/analytics/answer/9900444)

**What it standardizes**

Google’s own ingest for GA4. HTTPS POST with `api_secret` plus `measurement_id` or `firebase_app_id`. Body carries `client_id` or `app_instance_id` and an `events[]` array. Google states the protocol is meant to supplement gtag / GTM / Firebase, not replace them. Solo Measurement Protocol traffic gets partial reporting. Some names are reserved for automatic collection. ([GA4 MP](https://developers.google.com/analytics/devguides/collection/protocol/ga4))

**Proprietary?** Yes, as a system of record. The request format is publicly documented. The destination is Google Analytics. You do not get a portable schema, a self-hosted collector, or rights to the reporting model. Identity (`client_id`, `user_id`) is GA’s model, not Segment’s.

**Fit:** poor as the primary collection protocol for a new analytics system you own.

**License / openness.** Google documentation. Not an open standard. Not OSI-licensed as a spec.

**Clients.** Any HTTP client. Official tagging (gtag, GTM, Firebase) is the intended pair.

---

## 8. Agent and LLM telemetry

None of these replace product `track` events for "how many times was this slopkit agent pulled". They observe a model call.

### OpenTelemetry GenAI semantic conventions

**Official URL:** [https://github.com/open-telemetry/semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai) (pages under [opentelemetry.io/docs/specs/semconv/gen-ai](https://opentelemetry.io/docs/specs/semconv/gen-ai) redirect here)

Standardizes span/metric/event attributes for chat, embeddings, retrieval, tools, and `invoke_agent`. Token counts and optional message content. Stability is still Development in the published registry. ([GenAI attributes](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/))

**Fit:** good for "this run called gpt-x, 800 ms, 1.2k tokens". Poor for marketplace popularity.

**License.** Apache-2.0 (OpenTelemetry / CNCF).

**Clients.** Growing official GenAI instrumentations in `opentelemetry-*-contrib`, plus anything that emits OTLP.

### OpenLLMetry (Traceloop)

**Official URL:** [https://github.com/traceloop/openllmetry](https://github.com/traceloop/openllmetry)

OpenTelemetry instrumentations for LLM providers and vector DBs. The README states their conventions are now part of OpenTelemetry and that output is standard OTel data. The project has been migrating `llm.*` attributes to `gen_ai.*`. ([README](https://github.com/traceloop/openllmetry/), [semconv PR](https://github.com/traceloop/openllmetry/pull/3809))

**Fit:** good as an instrumentation layer that feeds OTel GenAI. Not a product-analytics protocol.

**License.** Apache-2.0. ([LICENSE](https://github.com/traceloop/openllmetry/blob/main/LICENSE))

**Clients.** Python package set, plus JS and Go sister repos.

### OpenInference (Arize)

**Official URL:** [https://github.com/Arize-ai/openinference](https://github.com/Arize-ai/openinference) / [spec README](https://github.com/Arize-ai/openinference/blob/main/spec/README.md)

A competing attribute taxonomy on OTLP spans (`openinference.span.kind` = LLM, AGENT, TOOL, RETRIEVER, …). Every OpenInference trace is a valid OTLP trace. Attribute names differ from OTel GenAI (`llm.token_count.prompt` vs `gen_ai.usage.input_tokens`). That split is why normalizers exist.

**Fit:** same bucket as OpenLLMetry. Prefer OTel GenAI for new work unless you already emit OpenInference.

**License.** Apache-2.0. ([LICENSE](https://github.com/Arize-ai/openinference/blob/main/LICENSE))

**Clients.** Instrumentations for OpenAI, LangChain, LlamaIndex, and others.

### Langfuse event model

**Official URLs:** [https://langfuse.com/docs/observability/data-model](https://langfuse.com/docs/observability/data-model), [https://langfuse.com/docs/observability/features/observation-types](https://langfuse.com/docs/observability/features/observation-types), [https://langfuse.com/docs/observability/sdk/overview](https://langfuse.com/docs/observability/sdk/overview)

Langfuse stores **observations** (steps) grouped by `trace_id` into a **trace**, optionally grouped by `session_id`. Observation types include `event`, `span`, `generation`, `tool`, `chain`. A generation carries model, tokens, and cost. The product is built on OpenTelemetry. Trace attributes include `user_id`, `session_id`, tags, metadata. ([data model](https://langfuse.com/docs/observability/data-model))

This is an LLM-ops data model. `user_id` here is "who triggered this chat", not a CDP identity graph.

**Fit:** partial for agent-run quality and cost. Poor as the only store for product analytics.

**License.** MIT outside `ee/` directories. ([langfuse LICENSE](https://github.com/langfuse/langfuse/blob/main/LICENSE))

**Clients.** Official Python and JS SDKs, plus OTel ingest.

### Segment Spec: AI Copilot

**Official URL:** [https://www.twilio.com/docs/segment/connections/spec/copilot](https://www.twilio.com/docs/segment/connections/spec/copilot)

Recommended `track` names for copilot UIs: Conversation Started, Message Sent, Message Received, Conversation Ended, Action Invoked, Media Generated, Component Loaded, Feedback Submitted. Properties include `conversationId` and `messageId`. This is a naming guide on top of Segment, not a new protocol.

**Fit:** partial for chat-shaped agent UX. Not for slopkit pull counts.

---

## Comparison

| Standard | Official home | Standardizes | Fit | Openness | Clients |
| --- | --- | --- | --- | --- | --- |
| Segment Spec | [segment.com/docs/connections/spec](https://segment.com/docs/connections/spec/) | Call types, identity, reserved traits/properties. Not schemas, not queries | **Good** | De-facto. Spec is vendor docs. JS SDK is MIT | Yes, many |
| Snowplow + Iglu | [docs.snowplow.io](https://docs.snowplow.io/docs/events/http-requests/) | Collector protocol, atomic fields, JSON Schema registry | **Partial / good** if you want validation | Apache-2.0 trackers and Iglu | Yes, official trackers |
| OpenTelemetry + GenAI | [opentelemetry.io](https://opentelemetry.io/), [semconv-genai](https://github.com/open-telemetry/semantic-conventions-genai) | Traces, metrics, logs, LLM span attributes | **Poor** for product events. **Partial** for agent internals | Apache-2.0, CNCF | Yes, all major languages |
| CloudEvents | [cloudevents.io](https://cloudevents.io/), [spec v1.0.2](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md) | Envelope metadata only | **Poor** as schema. **Partial** as wrapper | Apache-2.0, CNCF Graduated | Yes, official SDKs |
| PostHog | [posthog.com/docs/libraries/segment](https://posthog.com/docs/libraries/segment) | Own capture API. Segment destination mapping | **Good** as dest / product | MIT + proprietary `ee/` | Yes |
| RudderStack | [rudderstack.com/docs/api/http-api](https://www.rudderstack.com/docs/api/http-api/) | Segment-compatible HTTP API | **Good** as collector | Elastic-2.0 server | Yes |
| Jitsu | [jitsu.com/docs/sending-data/http](https://jitsu.com/docs/sending-data/http) | Segment-compatible JS + `/v1/batch` | **Good** (alias/screen thinner) | MIT | Yes |
| Activity Streams 2.0 | [w3.org/TR/activitystreams-core](https://www.w3.org/TR/activitystreams-core/) | Social activity JSON | **Poor** | W3C Rec, document license | ActivityPub, not analytics |
| GA Measurement Protocol | [developers.google.com/.../ga4](https://developers.google.com/analytics/devguides/collection/protocol/ga4) | GA4 ingest | **Poor** as system of record | Google proprietary destination | HTTP + Google tags |
| OpenLLMetry | [github.com/traceloop/openllmetry](https://github.com/traceloop/openllmetry) | OTel instrumentations for LLMs | **Partial** (ops, not product) | Apache-2.0 | Python / JS / Go |
| OpenInference | [github.com/Arize-ai/openinference](https://github.com/Arize-ai/openinference) | Alternate LLM span attributes on OTLP | **Partial** (ops) | Apache-2.0 | Many AI frameworks |
| Langfuse | [langfuse.com/docs/observability/data-model](https://langfuse.com/docs/observability/data-model) | Trace / observation / generation | **Partial** (LLM ops) | MIT + `ee/` | Official SDKs + OTel |

---

## Suggested split for this system

**Collect** Segment-shaped JSON.

```json
{
  "type": "track",
  "event": "Agent Run",
  "userId": "usr_123",
  "anonymousId": "anon_456",
  "properties": {
    "agent_id": "slopkit/foo",
    "duration_ms": 1840,
    "source": "slopkit-rig"
  },
  "timestamp": "2026-09-13T17:54:00.000Z"
}
```

Same shape for `Agent Pulled`. Use `identify` when you learn a stable user. Use `group` if agents or orgs are accounts.

Accept that payload on your own `/v1/track` (and batch). You then interoperate with Analytics.js, RudderStack, Jitsu, and a PostHog destination mapping.

**Store** one row per event. Keep `duration_ms` as a number. Do not pre-bucket percentiles in the collector.

**Query** in ClickHouse (or equivalent):

```sql
SELECT
  properties.agent_id,
  count() AS runs,
  uniqExact(userId) AS unique_users,
  quantilesTDigest(0.5, 0.7, 0.99)(properties.duration_ms) AS p50_p70_p99,
  max(properties.duration_ms) AS max_ms
FROM events
WHERE event = 'Agent Run'
GROUP BY properties.agent_id
```

**Optionally** emit OpenTelemetry GenAI spans from inside the run for tokens and model latency. Join on `messageId` / `trace_id` if you need both views. Do not make OTLP the only ingest.

**Skip** Activity Streams, GA Measurement Protocol as the source of truth, and CloudEvents as the product schema. Wrap in CloudEvents only if a broker in front already requires it.

---

## Sources

All claims above cite one of these first-party pages.

- [Segment Spec overview](https://segment.com/docs/connections/spec/)
- [Segment common fields](https://segment.com/docs/connections/spec/common/)
- [Segment Identify](https://segment.com/docs/connections/spec/identify/)
- [Segment Track](https://segment.com/docs/connections/spec/track/)
- [Segment HTTP API](https://segment.com/docs/connections/sources/catalog/libraries/server/http-api/)
- [Segment Analytics.js](https://segment.com/docs/libraries/analytics.js/)
- [Segment AI Copilot spec](https://www.twilio.com/docs/segment/connections/spec/copilot)
- [segmentio/analytics-next](https://github.com/segmentio/analytics-next/)
- [Snowplow tracker HTTP requests](https://docs.snowplow.io/docs/events/http-requests/)
- [Snowplow canonical event / tracker protocol](https://docs.snowplow.io/docs/fundamentals/canonical-event/)
- [Snowplow schemas and Iglu](https://docs.snowplow.io/docs/fundamentals/schemas/)
- [Snowplow custom events](https://docs.snowplow.io/docs/events/custom-events/)
- [snowplow/iglu](https://github.com/snowplow/iglu)
- [snowplow/iglu-central](https://github.com/snowplow/iglu-central)
- [OpenTelemetry primer](https://opentelemetry.io/docs/concepts/observability-primer/)
- [OpenTelemetry specification](https://github.com/open-telemetry/opentelemetry-specification)
- [OTel Metrics data model](https://opentelemetry.io/docs/specs/otel/metrics/data-model/)
- [OTel Metrics API](https://opentelemetry.io/docs/specs/otel/metrics/api/)
- [OTel enduser attributes](https://opentelemetry.io/docs/specs/semconv/registry/attributes/enduser/)
- [OTel user attributes](https://opentelemetry.io/docs/specs/semconv/registry/attributes/user/)
- [OTel GenAI move notice](https://opentelemetry.io/docs/specs/semconv/gen-ai)
- [open-telemetry/semantic-conventions-genai](https://github.com/open-telemetry/semantic-conventions-genai)
- [OTel GenAI attribute registry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/)
- [CloudEvents](https://cloudevents.io/)
- [CloudEvents spec v1.0.2](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/spec.md)
- [CloudEvents JSON format](https://github.com/cloudevents/spec/blob/v1.0.2/cloudevents/formats/json-format.md)
- [CNCF CloudEvents graduation](https://www.cncf.io/announcements/2024/01/25/cloud-native-computing-foundation-announces-the-graduation-of-cloudevents/)
- [PostHog Segment docs](https://posthog.com/docs/libraries/segment)
- [PostHog capture API](https://posthog.com/docs/api/capture)
- [RudderStack HTTP API](https://www.rudderstack.com/docs/api/http-api/)
- [Jitsu JS reference](https://jitsu.com/docs/sending-data/js-reference)
- [Jitsu HTTP API](https://jitsu.com/docs/sending-data/http)
- [Jitsu 2.0 Segment format](https://jitsu.com/docs/migration-from-classic/what-changed)
- [W3C Activity Streams 2.0](https://www.w3.org/TR/activitystreams-core/)
- [W3C Activity Vocabulary](https://www.w3.org/TR/activitystreams-vocabulary/)
- [GA4 Measurement Protocol](https://developers.google.com/analytics/devguides/collection/protocol/ga4)
- [GA4 Measurement Protocol reference](https://developers.google.com/analytics/devguides/collection/protocol/ga4/reference)
- [OpenLLMetry](https://github.com/traceloop/openllmetry)
- [OpenInference](https://github.com/Arize-ai/openinference)
- [Langfuse data model](https://langfuse.com/docs/observability/data-model)
- [ClickHouse quantile](https://clickhouse.com/docs/reference/functions/aggregate-functions/quantile)
- [ClickHouse quantileTDigest](https://clickhouse.com/docs/reference/functions/aggregate-functions/quantileTDigest)
- [ClickHouse quantilesTDigest](https://clickhouse.com/docs/reference/functions/aggregate-functions/quantilesTDigest)
- [ClickHouse uniq](https://clickhouse.com/docs/reference/functions/aggregate-functions/uniq)
- [ClickHouse uniqExact](https://clickhouse.com/docs/reference/functions/aggregate-functions/uniqExact)
- [ClickHouse AggregateFunction](https://clickhouse.com/docs/reference/data-types/aggregatefunction)
