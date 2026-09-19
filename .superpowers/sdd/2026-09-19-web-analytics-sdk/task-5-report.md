# Task 5 report: Forms and JS errors

## Implementation

- Added `bindForms` in `packages/web-analytics/src/instrument/forms.ts`.
  It listens for capture-phase `submit` events on `document`, checks for an
  `HTMLFormElement`, and tracks `Form Submitted` with only `id`, `name`,
  `action`, and `method`.
- Added `bindErrors` in `packages/web-analytics/src/instrument/errors.ts`.
  It listens for `error` and `unhandledrejection` on `window`, tracks `JS
  Error`, stringifies rejection reasons, and truncates stacks to 1024
  characters.
- Integrated both bindings into `init` and `close`, including the existing
  stale-client guard.

## TDD evidence

### RED

Added `packages/web-analytics/tests/forms-errors.test.ts` before production
implementation and ran:

```text
bash scripts/with-libstdcxx bun test packages/web-analytics/tests/forms-errors.test.ts
```

Result: 0 passed, 2 failed. The form assertion found no `Form Submitted`
event, and the error assertion found 0 `JS Error` events.

### GREEN

After implementing the bindings, ran the focused test:

```text
bash scripts/with-libstdcxx bun test packages/web-analytics/tests/forms-errors.test.ts
```

Result: 2 passed, 0 failed.

Then ran the complete package suite:

```text
bash scripts/with-libstdcxx bun test packages/web-analytics
```

Result: 22 passed, 0 failed.

Type checking also passed:

```text
bun x tsc -p packages/web-analytics/tsconfig.json --noEmit
```
