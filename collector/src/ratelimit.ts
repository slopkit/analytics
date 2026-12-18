export type RateLimitDecision =
  | { ok: true }
  | { ok: false; retryAfterSec: number };

export type RateLimiterOptions = {
  /** Sustained refill rate in tokens per second. `<= 0` disables the limiter. */
  ratePerSec: number;
  /** Bucket size. Defaults to twice the rate, so a short burst is allowed. */
  burst?: number;
  /** Hard cap on tracked buckets. Defaults to 10 000. */
  maxBuckets?: number;
  /** Clock in epoch milliseconds. Injected so tests never sleep. */
  now?: () => number;
};

export type RateLimiter = {
  take(bucket: string): RateLimitDecision;
  /** Tracked bucket count. Diagnostics and bound checks, not part of ingest. */
  size(): number;
};

type BucketState = { tokens: number; lastSeen: number };

export const DEFAULT_MAX_BUCKETS = 10_000;

/**
 * Token bucket keyed by an opaque string. Every bucket refills at the same rate
 * and is created full. The map is bounded: when it reaches `maxBuckets`, buckets
 * idle for a full refill are swept, then the least recently seen one is dropped.
 */
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const rate = options.ratePerSec;
  const burst = Math.max(1, options.burst ?? rate * 2);
  const maxBuckets = Math.max(1, options.maxBuckets ?? DEFAULT_MAX_BUCKETS);
  const now = options.now ?? Date.now;
  const buckets = new Map<string, BucketState>();
  const disabled = !(rate > 0);

  const refill = (state: BucketState, at: number) => {
    const elapsedSec = Math.max(0, at - state.lastSeen) / 1000;
    state.tokens = Math.min(burst, state.tokens + elapsedSec * rate);
    state.lastSeen = at;
  };

  const makeRoom = (at: number) => {
    if (buckets.size < maxBuckets) return;
    const idleMs = (burst / rate) * 1000;
    for (const [bucket, state] of buckets) {
      if (at - state.lastSeen >= idleMs) buckets.delete(bucket);
    }
    if (buckets.size < maxBuckets) return;
    let oldestBucket: string | undefined;
    let oldestSeen = Infinity;
    for (const [bucket, state] of buckets) {
      if (state.lastSeen < oldestSeen) {
        oldestSeen = state.lastSeen;
        oldestBucket = bucket;
      }
    }
    if (oldestBucket !== undefined) buckets.delete(oldestBucket);
  };

  return {
    take(bucket: string): RateLimitDecision {
      if (disabled) return { ok: true };
      const at = now();
      let state = buckets.get(bucket);
      if (state) {
        refill(state, at);
      } else {
        makeRoom(at);
        state = { tokens: burst, lastSeen: at };
        buckets.set(bucket, state);
      }
      if (state.tokens >= 1) {
        state.tokens -= 1;
        return { ok: true };
      }
      return {
        ok: false,
        retryAfterSec: Math.max(1, Math.ceil((1 - state.tokens) / rate)),
      };
    },
    size() {
      return buckets.size;
    },
  };
}
