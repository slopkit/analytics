---
title: Rate-limit the public analytics write key and compare it in constant time
status: status::draft
kind: task
---

# Rate-limit the public analytics write key and compare it in constant time

**What to build:** The marketing write key stays public on purpose, but ingest is rate-limited per key and key lookup is timing-safe. A stolen or published `sk_` cannot cheaply flood the `slopkit` instance.

**Blocked by:** None. Can start immediately.

**Source:** 2026-09-19 security review. Findings M2, C-02, C-06. Repo: `slopkit/analytics`. Tiny: one task, no epic.

## Files

- `collector/src/instance.ts` — `resolveInstance` / `Map.get`
- `collector/src/http.ts` — ingest routes, CORS

## Acceptance

- [ ] Write-key compare uses `crypto.timingSafeEqual` (or equivalent) on equal-length buffers.
- [ ] Ingest for the public key has a documented rate limit that returns 429.
- [ ] Tests cover reject/429. No exploit PoCs.

## Verify

- Existing `collector/tests/instance_http.test.ts` plus new cases.