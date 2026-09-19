# Analytics SDK whole-branch review fixes

## Covered fixes

- Added package version `0.1.0`; `npm pack --dry-run ./packages/analytics` succeeds.
- Dropped queued events without a truthy `userId` or `anonymousId`.
- Dropped `track` events with a missing or empty event name.
- Dropped metric values unless they are finite numbers.
- Added the `createAnalytics` local-daemon and hosted-collector JSDoc.
- Wrapped browser global stubbing in lifecycle and queue tests with `try/finally`.

## Verification

Command:

```text
bash scripts/with-libstdcxx bun test packages/analytics collector/tests/cors.test.ts
```

Output:

```text
18 pass
0 fail
52 expect() calls
Ran 18 tests across 5 files. [447.00ms]
```

Additional packaging check:

```text
npm pack --dry-run ./packages/analytics
@slopkit/analytics@0.1.0
```
