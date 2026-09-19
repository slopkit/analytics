---
title: Rate-limit the public analytics write key and compare it in constant time
status: status::draft
kind: task
---

# Rate-limit the public analytics write key and compare it in constant time

**What to build:** The marketing write key stays public on purpose. Ingest gets a
per-key and per-source rate limit that returns 429, and the write-key comparison no
longer short-circuits on string equality. A published `sk_` cannot cheaply flood the
`slopkit` instance.

**Blocked by:** None. Can start immediately.

**Source:** 2026-09-19 security review, findings M2, C-02, C-06. Repo
`slopkit/analytics`. One task, no epic. No exploit PoCs: tests assert status codes
and bucket behaviour, never timing distributions.

## Decisions to confirm

These are the calls I made; they are the review points for Witold.

1. **Two buckets, same limiter.** Per write key (post-auth, keyed by `instance`, so
   the raw secret is never a map key) and per client source IP. A per-key bucket
   alone lets one attacker starve every honest client of that key; a per-IP bucket
   alone is defeated by address rotation. Both come from the same token-bucket
   implementation, so the second costs a few lines.
2. **Defaults on by default.** 100 rps per key, 50 rps per source, burst = 2× the
   rate. `0` disables. Starting numbers, not load-tested truth — say so in USAGE.md
   so a launch can raise them before someone files a bug.
3. **Hash first, then `timingSafeEqual`; no early exit.** Keys are compared as
   SHA-256 digests (fixed 32 bytes, which is also what `timingSafeEqual` requires)
   over every configured key with the match accumulated rather than returned early.
   This is the literal reading of the acceptance criterion and is auditable.
4. **Source IP is the socket address unless `COLLECTOR_TRUST_PROXY` is on.** Behind
   the hosted ingress every request arrives from the ingress, so per-source limiting
   is useless without `x-forwarded-for`; trusting that header unconditionally would
   let any client pick its own bucket. Default off; `deploy.nix` sets it.
5. **429 is plain text with `retry-after`, shaped like the existing errors.** No new
   error envelope, no JSON body, and it goes through `withCors` like every other
   ingest response so the browser SDK can see it.
6. **Rate-limit before the body is read.** The check sits after auth resolution and
   before `req.arrayBuffer()`, so a flood is not also a 4 MiB allocation and a
   `CHECKPOINT` per request.

## Files

- `collector/src/ratelimit.ts` (new) — token bucket, injected clock, idle eviction
- `collector/src/instance.ts` — digest lookup replaces `Map.get` on raw keys
- `collector/src/config.ts` — limiter env, digested key map, `trustProxy`
- `collector/src/http.ts` — limiter call site in `respond()`, client-IP helper
- `collector/tests/ratelimit.test.ts` (new), `collector/tests/instance_http.test.ts`
- `USAGE.md` (env + 429), `CONTEXT.md` (one term: ingest rate limit)

## Approach

**`collector/src/ratelimit.ts`.** `createRateLimiter({ ratePerSec, burst, now })`
returning `{ take(bucket: string): { ok: true } | { ok: false; retryAfterSec: number } }`.
Classic token bucket: `tokens = min(burst, tokens + elapsed * rate)` on access, consume
one on `ok`, `retryAfterSec` = the time until one token refills, rounded up, minimum 1.
`ratePerSec <= 0` returns `ok` without touching the map. `now` is injected so tests use
a fake clock instead of sleeping.

The map is the memory risk: an attacker with many source addresses grows it unbounded.
Sweep lazily on insert (drop buckets idle longer than a full refill) and cap entries —
evict the least recently seen when the cap is hit. Both are a handful of lines and both
get a test.

**`collector/src/instance.ts`.** `resolveInstance` keeps its current signature and
contract — empty map still stamps the default instance with no key, which is the
local-first path and must stay open. What changes: the config supplies digests instead
of raw keys, and the presented key is hashed the same way before comparison.

```ts
// shape, not the final code
function keyDigest(key: string): Buffer;          // sha256, 32 bytes
const matched = keyDigests.findIndex((d) => timingSafeEqual(d, presented));
```

Loop over all digests, no early `return` inside the loop, then map the index back to the
instance. Also reject an `authorization` header longer than 512 bytes before decoding,
and keep decoding tolerant — malformed base64 must produce `{ ok: false }` (401), never a
throw that surfaces as 503. `config.ts` derives the digest list from `writeKeys` at load,
so `instanceByKey` disappears from `CollectorConfig`.

**`collector/src/http.ts`.** One limiter instance per server, created in
`startCollectorHttp`. In `respond()`, after `resolveInstance` succeeds and before the body
read:

```ts
const key = limiter.take(resolved.instance);
if (!key.ok) return tooMany(key.retryAfterSec);
const ip = limiter.take(`ip:${clientSource(req, server, cfg.trustProxy)}`);
if (!ip.ok) return tooMany(ip.retryAfterSec);
```

Prefix the IP bucket (`ip:`) so it can never collide with an instance name, and skip the
IP bucket when the address is unavailable. `clientSource` uses `server.requestIP(req)`
from Bun's `fetch(req, server)` argument, and reads the first `x-forwarded-for` entry only
when `trustProxy` is set. Auth failures stay 401 and are not rate-limited by key — the IP
bucket is what covers unauthenticated floods.

**Tests.** `ratelimit.test.ts`: burst then 429, refill with the clock advanced, `0`
disables, idle buckets evicted, cap honoured, `retryAfterSec >= 1`. `instance_http.test.ts`
gets cases with small limits passed through `startCollector`: same-key flood → 429 with
`retry-after` and CORS headers, second key unaffected, unknown key still 401, and
`resolveInstance` returning the right instance for keys that share a prefix (`sk_a` vs
`sk_ab`) — a correctness test for the loop, deliberately not a timing assertion.

**Docs.** USAGE.md: the three env vars, the 429 contract, and the note that the defaults
are a starting point. CONTEXT.md: one line for *ingest rate limit* beside the existing
terms.

## Acceptance

- [ ] Presented write keys are hashed and compared with `crypto.timingSafeEqual` over
      all configured digests, with no early exit and no raw-key equality check left on
      the ingest path.
- [ ] Ingest is rate-limited per write key and per client source, with the documented
      defaults, and returns 429 with `retry-after` and CORS headers.
- [ ] The limiter is checked before the body is buffered, and `429` never reaches
      persist or `CHECKPOINT`.
- [ ] Limiter state is bounded: idle buckets evicted and a hard entry cap enforced.
- [ ] Limiter can be disabled (`0`) and configured by env; `COLLECTOR_TRUST_PROXY`
      gates `x-forwarded-for`.
- [ ] The no-key local-first path still stamps `COLLECTOR_INSTANCE` unchanged.
- [ ] Tests cover burst/reject/refill/429/isolation/prefix-key correctness. No exploit
      PoCs, no timing assertions.
- [ ] USAGE.md and CONTEXT.md updated.

## Verify

- `bash scripts/with-libstdcxx bun test collector/tests/ratelimit.test.ts collector/tests/instance_http.test.ts`
- `bash scripts/with-libstdcxx bun test` — full suite, including the existing
  `instance.test.ts` and `cors.test.ts`, which must pass unmodified except where the
  digest map changes the config shape.
- Manual: start `rat`, POST a burst with one key until 429, confirm `retry-after` and
  that a second key still gets 200.

## Out of scope

Explicitly not here, so the review does not read as unfinished work. SDK/client backoff on
429 is a separate concern in `packages/`; persistence or cross-replica sharing of counters
(each collector process limits independently); WAF/CDN level protection; per-event or
per-byte quotas; panel changes; and any change to the empty-map default-instance
behaviour, which is deliberate for local use.

## Risks

- **Default numbers throttle real traffic.** Mitigation: documented, configurable, and
  a clear 429 with `retry-after`.
- **Per-source limits misattribute behind the ingress.** Mitigation: `trustProxy` off by
  default and set explicitly in `deploy.nix`; sockets are the fallback.
- **Limiter map becomes the attack.** Mitigation: eviction plus cap, both tested.
- **Digest loop cost per request.** Linear in the number of configured keys (single
  digits here), and it runs before any I/O.
