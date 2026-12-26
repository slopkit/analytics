# Web analytics

Date: 2026-09-19

A browser package that wraps `@slopkit/analytics`. Pages call `init` with a write key. The collector hosts the IIFE so a snippet does not pass a host. Identity is first-party cookies. The package auto-instruments ordinary site analytics.

This extends `2026-09-19-analytics-sdk-design.md`. Vocabulary is in `CONTEXT.md`.

## Goals

- New workspace package `packages/web-analytics`, npm name `@slopkit/web-analytics`.
- Two artifacts from the same source: an IIFE at `dist/sdk.js` and an ESM at `dist/index.js`.
- Collector `GET /sdk.js` serves that IIFE. `rat` and the collector image embed the file.
- IIFE `init` takes only the write key. Host is the script URL origin captured at load.
- npm `init` takes `writeKey` and `host`. The module is served from the site, not the collector.
- Cookies hold `anonymousId`, optional `userId`, and a 30-minute session start.
- Auto-instrument page views, Web Vitals, navigation duration, scroll timings, engagement, clicks, forms, and JS errors.
- No first-class `/web` panel page. Infer and catalog stay generic.

## Non-goals

- Changing `@slopkit/analytics` identity rules. The generic SDK still does not write cookies.
- `instance` on `init` or on the wire. The collector stamps instance from the write key.
- A third bag besides event `properties` / `traits` / `context` and metric `attributes`.
- Consent UI or an SDK opt-out. Collector opt-out is unchanged.
- The `web-vitals` npm package. Use `PerformanceObserver` and Navigation Timing.
- Form field values, password-field clicks, source maps, same-origin click heatmaps.
- OTLP traces or logs from this package.

## Package

Path: `packages/web-analytics`. Name: `@slopkit/web-analytics`. Add it to the root workspace list.

It depends on `@slopkit/analytics` and bundles that code into both artifacts. The generic package does not import `document` or cookies.

```ts
export function init(writeKeyOrOpts: string | WebInitOptions): Analytics;

export type WebInitOptions = {
  writeKey: string;
  host?: string;
  flushIntervalMs?: number;
  fetchImpl?: typeof fetch;
};
```

`Analytics` is the object `createAnalytics` already returns (`events`, `metrics`, `flush`, `close`) plus the web `identify` behavior below.

IIFE load stores `document.currentScript.src` origin immediately. After that, `currentScript` is null.

- IIFE: `slopkit.init("write-key")` or `slopkit.init({ writeKey })`. `host` may be omitted. If it is omitted, use the captured script origin. If both are missing, throw.
- npm: `import { init } from "@slopkit/web-analytics"`. `host` is required. Throw if missing.

`init` calls `createAnalytics({ host, writeKey, flushIntervalMs, fetchImpl })`, starts cookies and listeners, and returns the client. A second `init` returns the same client and does not attach listeners twice.

`close()` removes web listeners, restores `history.pushState` and `history.replaceState`, and calls the generic `close()`. It does not clear cookies.

```html
<script src="https://collector.example/sdk.js"></script>
<script>
  slopkit.init("write-key");
</script>
```

```ts
import { init } from "@slopkit/web-analytics";
init({ writeKey: "write-key", host: "https://collector.example" });
```

## Collector host

`GET /sdk.js` returns the IIFE with `content-type: application/javascript; charset=utf-8` and `cache-control: no-cache`. Status 200. No CORS headers on this path. Classic `<script src>` does not need them. Quack routes stay unchanged. Other `GET` paths stay 404.

Write-key checks do not apply. The file is public.

Embed `dist/sdk.js` so compiled `rat` and the collector image do not read the workspace at runtime. Dev `bun run` may read `packages/web-analytics/dist/sdk.js` from the product root after that package has been built. `compile:collector`, `compile:rat`, and image builds run the web-analytics IIFE build first.

## Identity

The generic SDK still drops events without `userId` or `anonymousId`. This package fills those fields before enqueue.

Cookies are first-party `document.cookie` on the site origin. Not `Set-Cookie` from the collector.

| Cookie | Role | Lifetime |
| --- | --- | --- |
| `sk_anonymous_id` | UUID, sent as `anonymousId` | 1 year (`Max-Age=31536000`) |
| `sk_user_id` | Set only by `identify`, sent as `userId` | 1 year |
| `sk_session_started` | Session start timestamp (ms) | sliding 30 minutes |

All three use `Path=/`, `SameSite=Lax`, and `Secure` when the page is `https:`.

Create `sk_anonymous_id` on first `init` if missing. The session cookie value is the original start time. On each `init` and each auto-instrumented signal, rewrite that same value with a fresh 30-minute `Max-Age`. If the cookie is missing or its value is older than 30 minutes, write a new start.

If a cookie write fails, keep `anonymousId` and session start in memory for this load. Tag every event and metric that carries that `anonymousId` with `anonymousIdScope: "page"` (event `context`, metric `attributes`). Omit the key when the cookie was written.

`identify({ userId, traits, ... })` writes `sk_user_id` and calls `events.identify` with the cookies plus context.

Manual `track` / `page` / `record` on the returned client get the same ids and the same event `context`.

Do not send `instance`.

## Event context

Every event `context`:

- `page`: `path`, `url`, `title`, `referrer`, `search`
- `userAgent` (raw `navigator.userAgent`)
- `locale` (`navigator.language`)
- `timezone` (`Intl.DateTimeFormat().resolvedOptions().timeZone`)
- `screen`: `width`, `height`, `density`
- `campaign`: `utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` when present on the page URL
- `library`: `{ name: "@slopkit/web-analytics", version }` from this package's `package.json`
- `anonymousIdScope`: `"page"` only when the anonymous cookie could not be written

## Metric attributes

Metrics have no identity columns. Every `record` from this package sets `attributes`:

- `anonymousId`
- `userId` when the user cookie exists
- `path` (`location.pathname`)
- `anonymousIdScope`: `"page"` only in the memory-id case

Do not copy user agent, screen, UTMs, title, or full URL onto metrics.

## Auto-instrumentation

`init` attaches listeners. The page may still call `events.*` and `metrics.record`. Listeners catch their own errors and do not throw into the page. A missing Performance API skips that metric.

### Page

`events.page()` on first load and on SPA changes. Wrap `history.pushState` and `history.replaceState`. Listen to `popstate` and `hashchange`. A call or event that leaves the address as it was sends nothing: routers use `replaceState` to save the scroll position.

The first page is sent at once. A later one waits until `document.title` changes, for at most 5 seconds, because routers set the title after the address. It is sent early on `flush`, `close`, `pagehide`, a hidden tab or the next address change; `title` is then left out if it is still the one the last page was sent with and the path is not. A title that already differs from the last page's at the navigation was probably set first, so that page waits at most 1 second. An empty title counts as not set yet. Timestamp, address and context are those of the navigation.

Properties: `path`, `title`, `url`, `referrer`, `search`.

Not a `track` named `Page Viewed`.

Mark page start at each navigation, not when its `page()` is sent, so `pageMs` on clicks is ms since that mark.

### Metrics

| Name | Value | Unit | When |
| --- | --- | --- | --- |
| `web.vital.lcp` | LCP | `ms` | first report |
| `web.vital.inp` | INP | `ms` | first report |
| `web.vital.cls` | CLS | `1` | first report |
| `web.vital.fcp` | FCP | `ms` | first report |
| `web.vital.ttfb` | TTFB | `ms` | first report |
| `web.navigation.duration` | load duration | `ms` | Navigation Timing / `load` |
| `web.scroll.depth` | `performance.now()` when the step is first crossed | `ms` | every 5% (5, 10, … 100), once per step per page |
| `web.engagement.ms` | time the document was visible on this page | `ms` | `pagehide` or `visibilitychange` hidden |

`web.scroll.depth` sets `attributes.percent` to 5, 10, … 100. The value is not the percent.

### Form submitted

`track` event `Form Submitted`. Properties: `id`, `name`, `action`, `method`. Never input values.

### JS error

`track` event `JS Error` on `window.error` and `unhandledrejection`.

Properties: `message`, `filename`, `lineno`, `colno`, `stack` (truncate to 1024 chars), `kind` (`error` or `unhandledrejection`).

### Click

`track` event `Click` on `document` `click`. One event per click. There is no separate `Outbound Link Clicked`.

Skip the event when the target is `input[type=password]` or inside one.

Properties:

- `tag` — lowercased tag name
- `id` — element `id` if any
- `name` — `name` if any
- `class` — `className` string
- `text` — visible text, max 256 chars, never from `input` / `textarea` / `select`
- `href` — closest ancestor `a[href]`
- `path` — `location.pathname`
- `outbound` — `true` when that `href` is another host
- `pageMs` — ms since the last page start
- `sessionMs` — ms since `sk_session_started` (or the in-memory start)
- `domPath` — array from document toward the target, each step `{ tag, id, class, index }`
  - `tag` lowercased
  - `id` or `null`
  - `class` array of tokens (not the string used on the event `class` property)
  - `index` 0-based index in `parentElement.children`
  - at most 32 steps, walking up from the target

`domPath` size budget so the whole event stays under 32_768 bytes (the generic SDK drops larger items):

1. At most 8 class tokens per step, first in `classList` order. Each token at most 64 characters.
2. If the serialized event is still too large, clear `class` on the outermost steps first.
3. Then drop outermost steps. Always keep the target.
4. Then shorten `text` and `href`.

Build the payload so it fits. Do not enqueue an oversized `Click` and rely on the generic drop.

## Flush and privacy

Queue, chunks, write-key `btoa`, retries, and `pagehide` / `visibilitychange` flush stay in `@slopkit/analytics`.

Record `web.engagement.ms` on hidden / `pagehide`, then let the generic keepalive flush run.

No form control values. Stacks max 1024 chars. Outbound and click `text` max 256 chars. `page` `url` and `search` keep the address bar, including query strings.

## Tests

Package tests import source, not the minified IIFE, except one test that builds or reads `dist/sdk.js` and checks the collector route.

- Cookie write sets `anonymousId` on `page` and on a metric `attributes`.
- Cookie write failure uses a memory id and sets `anonymousIdScope: "page"` on events and metrics.
- `page()` on load and after `pushState`.
- Scroll: `value` is ms, `attributes.percent` is the step, one point per 5% step.
- Click includes `pageMs`, `sessionMs`, and `domPath` with `tag` / `id` / `class` / `index`.
- Click skipped for password targets.
- Oversized `domPath` class lists are trimmed so the event is still flushed, not dropped.
- Form submit has no field values.
- JS Error from `error` and `unhandledrejection`.
- Second `init` does not double-bind.
- `close()` restores history and removes listeners.
- npm-style `init` without `host` throws.
- IIFE-style `init(writeKey)` uses the captured script origin.

Collector:

- `GET /sdk.js` is 200, JavaScript, body contains `slopkit` and `init`.
- `GET /sdk.js` has no `access-control-allow-origin`.
- After `init` against `startCollector`, a `page` row exists in DuckDB.

## Docs

`CONTEXT.md` has a **Web analytics** term. **SDK** stays `@slopkit/analytics`.

`USAGE.md` shows the script tag (`/sdk.js` + `slopkit.init`) and the npm `init({ writeKey, host })` example.

No `/web` system page. No template catalog files for these names in this change. Infer lists them when they arrive.
