---
title: Rate-limit the public analytics write key and compare it in constant time
status: status::ready
kind: task
---

# Rate-limit the public analytics write key and compare it in constant time

**Outcome:** a published `sk_` cannot cheaply flood the `slopkit` instance. Ingest
answers 429 with `retry-after` once a write key or a client source exceeds its bucket,
the write-key check no longer short-circuits on string equality, and local-first
ingest with no key keeps working exactly as it does now.

**Source:** 2026-09-19 security review, findings M2, C-02, C-06. No exploit PoCs: checks
assert status codes and bucket behaviour, never timing distributions.

## Problem and evidence

Two things in the ingest path are wrong under abuse, and the review found both.

The presented write key is compared by a `Map` lookup on the raw secret
(`collector/src/instance.ts`). Equality returns at the first differing byte, so the
comparison leaks how much of a guessed key is right — and with the marketing key public,
the secret is not secret anyway, leaving cost as the only control.

Nothing bounds how often a key may be used. One published key can drive unlimited
batches, each buffering up to the body limit and reaching `CHECKPOINT`; the `slopkit`
instance shares that fate with every other caller. Ingest has no 429 at all today, so a
client has no signal to back off.

## In scope

- Per-write-key and per-client-source limits on ingest, with 429 and `retry-after`.
- Constant-time comparison of the presented key against every configured key, no early exit.
- Both limits and the proxy-trust switch configured by env; `0` disables a limit.
- Bounded limiter memory: idle buckets evicted, hard entry cap.
- The 429 shaped like existing ingest errors — plain text, CORS headers — and emitted
  before the body is buffered.
- USAGE.md and CONTEXT.md updated.

## Out of scope

- SDK/client backoff on 429; that is a `packages/` concern with its own review.
- Persistence or cross-process sharing of counters; each collector limits independently.
- WAF/CDN protection, per-event or per-byte quotas, panel changes.
- The empty-key-map default-instance path, which stays open by design for local use.

## Risks and unknowns

- **The defaults throttle real traffic.** 100 rps per key and 50 rps per source are a
  guess, not load-tested truth. Check: raise and lower both through env against a running
  collector and see the boundary move; fallback: documented knobs and a plain "these are
  starting numbers" line in USAGE.md.
- **Per-source limits misattribute behind the hosted ingress**, where every socket is the
  ingress. Check: with `COLLECTOR_TRUST_PROXY` set a request carrying `x-forwarded-for`
  resolves the client address, and with it unset the socket address wins. Fallback:
  sockets only; per-key limiting still holds.
- **The limiter map becomes the attack** when sources rotate. Check: fill past the entry
  cap and advance the clock past idle eviction; state stays bounded and a live bucket
  either survives or is evicted fairly. Fallback: a cap small enough that the worst case
  is a few MB.
- **A malformed `authorization` must not throw** and surface as 503. Check: garbage,
  truncated base64, and an oversized header all yield 401.
- **Digest loop cost per request** is linear in configured keys (single digits here) and
  runs before any I/O. Noted so nobody adds a per-request allocation to "fix" it.

## Dependencies

None. Can start immediately.

## Approach

The key check stays where it is (`resolveInstance`) and keeps its contract: an empty key
map stamps the default instance with no key, which is the local-first path. Config
supplies SHA-256 digests instead of raw keys and the presented key is digested the same
way; the loop over all digests accumulates a match index rather than returning inside the
loop, then maps the index back to the instance. Digesting first gives a fixed 32-byte
compare — what `crypto.timingSafeEqual` requires — and removes length as a signal. Reject
an oversized header before decoding and treat undecodable input as an auth failure.
`instanceByKey` disappears from the config surface; nothing else should read raw keys.

The limiter is its own module with an injected clock, so tests advance time instead of
sleeping: a factory taking rate, burst, and `now`, whose `take(bucket)` returns ok or a
retry delay in whole seconds (minimum 1). Refill on access, consume one on success, skip
the map entirely when the rate is `<= 0`, sweep buckets idle past a full refill on insert,
and evict least-recently-seen above a hard cap.

Each request takes two buckets from the same limiter: the resolved instance after auth,
and the client source under a prefix that cannot collide with an instance name. A per-key
bucket alone lets one attacker starve every honest holder of that key; a per-source bucket
alone is defeated by address rotation — the second bucket costs a few lines, so both. The
source is the socket address via Bun's `server.requestIP`, or the first `x-forwarded-for`
entry only when `COLLECTOR_TRUST_PROXY` is set; trusting the header unconditionally would
let any client choose its bucket, so it is off by default and `deploy.nix` turns it on for
the hosted ingress. Skip the source bucket when no address is available; auth failures
stay 401 and are covered by the source bucket, not by a key.

The call site is the ingest request handler, after instance resolution and before the
body is read, so a flood is not also a body allocation and a `CHECKPOINT` per request.
The 429 goes through the same CORS wrapper as other ingest responses and carries
`retry-after`; no new error envelope, so the browser SDK can observe it. Rejected: a
shared counter store (out of scope), a per-key bucket alone, and trusting
`x-forwarded-for` by default.

## Acceptance criteria

- A valid key with tokens in both buckets is accepted; once that key's bucket is empty the
  response is 429 with a `retry-after` of at least one second and the usual CORS headers.
- Exceeding the source bucket from one address returns 429 even for a different valid key,
  and a key exhausted on one address does not block a different key from another address.
- With `COLLECTOR_TRUST_PROXY` unset the socket address is the source; with it set, the
  first `x-forwarded-for` entry is.
- A 429 response never reaches persistence or `CHECKPOINT`.
- With both rates set to `0`, a burst that would otherwise be limited is accepted.
- Presented keys are compared against every configured digest with
  `crypto.timingSafeEqual`, with no early exit and no raw-key equality left on the ingest
  path; keys that share a prefix each resolve to their own instance.
- An unknown, malformed, or oversized `authorization` value yields 401, never 500 or 503.
- The no-key local-first configuration still stamps `COLLECTOR_INSTANCE` with no key.
- Under many distinct sources, limiter state stays bounded: idle buckets are evicted and
  the entry cap holds.
- USAGE.md documents the env knobs, the 429 contract, and that the defaults are a starting
  point; CONTEXT.md defines *ingest rate limit*.

## Proof

- `bash scripts/with-libstdcxx bun test collector/tests/ratelimit.test.ts collector/tests/instance_http.test.ts`
  — burst, reject, refill on a fake clock, disable, idle eviction, entry cap, minimum
  `retry-after`; HTTP cases for 429 with `retry-after` and CORS, second-key isolation,
  401 on bad auth, and prefix-sharing keys resolving to different instances.
- `bash scripts/with-libstdcxx bun test` — full suite, including the existing
  `instance.test.ts` and `cors.test.ts`, unmodified except where the config shape changes.
- Manual: start `rat`, POST a burst with one key until 429, confirm `retry-after` and that
  a second key still gets 200.
- No timing assertions and no exploit PoCs; the compare is proven by code shape and the
  prefix-correctness case.

## Decisions

Settled when this plan was approved: two buckets from one limiter; defaults 100 rps per
key and 50 rps per source, burst 2× the rate, `0` disables; hash-then-`timingSafeEqual`
with no early exit; `COLLECTOR_TRUST_PROXY` off by default and set in `deploy.nix`; a
plain-text 429 with `retry-after` through the CORS wrapper; the limit checked before the
body is read. No open decisions remain.
