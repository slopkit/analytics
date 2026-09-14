# Task 6 Report: Panel USE bind

## TDD evidence

- Added `panel/tests/bind_instance.test.ts` with the required file-attach fallback test.
- Confirmed the new test failed before implementation because `bindInstanceCatalog` was not exported.
- Confirmed the focused test passes: `1 pass, 0 fail`.
- Confirmed the full suite passes: `58 pass, 0 fail` across 19 files.
- `git diff --check` passes.

## Files

- Added `panel/src/instance.ts` with panel-local instance validation.
- Added `panel/tests/bind_instance.test.ts`.
- Updated `panel/src/config.ts` to load and validate `PANEL_INSTANCE`, defaulting to the repository basename.
- Updated `panel/src/db.ts` to attach the collector as `_src`, bind instance views, and issue `USE <instance>.collector`.
- Updated `panel/src/main.ts` to bind the configured instance and retain the panel catalog.
- Updated `panel/src/http.ts` to pass and use the panel catalog for cache operations.
- Updated `panel/src/cache.ts` to qualify cache CTAS, count, and parquet COPY with the panel catalog.

## Concerns

- Existing catalog/infer SQL still references `collector.*`; rewriting those queries is intentionally deferred to Task 7.
- The implementation does not require a live Quack server; the regression test uses the specified file-attach fallback.
