# Task 4 Report: Vitals, navigation, scroll, engagement

## Implementation

- Added first-value Web Vitals recording for LCP, INP, CLS, FCP, and TTFB.
- Added navigation duration recording from the navigation performance entry on `load`.
- Added five-step scroll depth recording with a `performance.now()` millisecond value.
- Added visible-time engagement recording on `visibilitychange` and `pagehide`.
- Bound all four instruments during `init`, reset scroll steps after each page, and unbound them from owned client `close()` calls.
- Missing or unsupported `PerformanceObserver` entry types are skipped without throwing.

## TDD evidence

### RED

Command:

```text
bash scripts/with-libstdcxx bun test packages/web-analytics/tests/metrics.test.ts
```

Result: 4 tests failed because the four metrics were not implemented. After correcting the test DOM fixture so it could exercise `document.documentElement`, the failures were:

- scroll depth: expected 2 points, received 0
- engagement: expected `web.engagement.ms`, received none
- LCP: expected `web.vital.lcp`, received none
- navigation: expected `web.navigation.duration`, received none

### GREEN

Command:

```text
bash scripts/with-libstdcxx bun test packages/web-analytics
```

Result: 19 passed, 0 failed.

Command:

```text
bun run --cwd packages/web-analytics build
```

Result: browser bundles built and TypeScript compilation passed.

## Self-review

- Instrument callbacks guard their work with `try/catch` so page events do not receive instrumentation errors.
- `close()` checks client ownership before unbinding, preserving the stale-client safety behavior.
- Scroll steps are reset by the existing page lifecycle callback.
- The changes are limited to Task 4 files and its tests.
