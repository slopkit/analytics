import { describe, expect, test } from "bun:test";
import { createRateLimiter } from "../src/ratelimit.ts";

describe("rate limiter", () => {
  test("allows the burst then rejects with a retry delay", () => {
    const clock = { t: 0 };
    const limiter = createRateLimiter({
      ratePerSec: 2,
      burst: 3,
      now: () => clock.t,
    });
    expect(limiter.take("a")).toEqual({ ok: true });
    expect(limiter.take("a")).toEqual({ ok: true });
    expect(limiter.take("a")).toEqual({ ok: true });
    const rejected = limiter.take("a");
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.retryAfterSec).toBe(1);
    }
  });

  test("refills as the clock advances", () => {
    const clock = { t: 0 };
    const limiter = createRateLimiter({
      ratePerSec: 2,
      burst: 2,
      now: () => clock.t,
    });
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(false);

    clock.t += 500;
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(false);

    clock.t += 1000;
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(false);
  });

  test("never refills past the burst", () => {
    const clock = { t: 0 };
    const limiter = createRateLimiter({
      ratePerSec: 1,
      burst: 2,
      now: () => clock.t,
    });
    expect(limiter.take("a").ok).toBe(true);
    clock.t += 60_000;
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(false);
  });

  test("retryAfterSec is at least one second", () => {
    const clock = { t: 0 };
    const limiter = createRateLimiter({
      ratePerSec: 0.25,
      burst: 1,
      now: () => clock.t,
    });
    expect(limiter.take("a").ok).toBe(true);
    const rejected = limiter.take("a");
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.retryAfterSec).toBe(4);
  });

  test("a zero rate disables the limiter without tracking buckets", () => {
    const limiter = createRateLimiter({ ratePerSec: 0 });
    for (let i = 0; i < 1000; i += 1) {
      expect(limiter.take("a")).toEqual({ ok: true });
    }
    expect(limiter.size()).toBe(0);
  });

  test("negative rates disable the limiter too", () => {
    const limiter = createRateLimiter({ ratePerSec: -5 });
    expect(limiter.take("a")).toEqual({ ok: true });
    expect(limiter.size()).toBe(0);
  });

  test("buckets are independent", () => {
    const clock = { t: 0 };
    const limiter = createRateLimiter({
      ratePerSec: 1,
      burst: 1,
      now: () => clock.t,
    });
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(false);
    expect(limiter.take("b").ok).toBe(true);
  });

  test("drops buckets idle for a full refill when the cap is reached", () => {
    const clock = { t: 0 };
    const limiter = createRateLimiter({
      ratePerSec: 1,
      burst: 2,
      maxBuckets: 2,
      now: () => clock.t,
    });
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("b").ok).toBe(true);
    expect(limiter.size()).toBe(2);

    clock.t += 3_000;
    expect(limiter.take("c").ok).toBe(true);
    expect(limiter.size()).toBe(1);
  });

  test("evicts the least recently seen bucket when nothing is idle", () => {
    const clock = { t: 0 };
    const limiter = createRateLimiter({
      ratePerSec: 1,
      burst: 1,
      maxBuckets: 2,
      now: () => clock.t,
    });
    expect(limiter.take("a").ok).toBe(true);
    clock.t += 1_000;
    expect(limiter.take("b").ok).toBe(true);
    clock.t += 1_000;
    expect(limiter.take("b").ok).toBe(true);

    // Both buckets have been seen within one refill, so eviction drops "a".
    expect(limiter.take("c").ok).toBe(true);
    expect(limiter.size()).toBe(2);
    // "a" comes back fresh with its full burst.
    expect(limiter.take("a").ok).toBe(true);
    expect(limiter.take("a").ok).toBe(false);
  });

  test("the cap holds under a flood of distinct buckets", () => {
    const limiter = createRateLimiter({
      ratePerSec: 1,
      burst: 1,
      maxBuckets: 64,
      now: () => 0,
    });
    for (let i = 0; i < 5_000; i += 1) limiter.take(`ip:10.0.0.${i}`);
    expect(limiter.size()).toBe(64);
  });
});
