import { describe, expect, test } from "bun:test";
import { DEFAULT_HISTOGRAM_BOUNDS, fillAggregates } from "../src/metrics_fill.ts";

describe("fillAggregates", () => {
  test("raw value becomes a one-observation aggregate", () => {
    const a = fillAggregates({ value: 184 }, DEFAULT_HISTOGRAM_BOUNDS);
    expect(a.count).toBe(1n);
    expect(a.sum).toBe(184);
    expect(a.min).toBe(184);
    expect(a.max).toBe(184);
    expect(a.buckets.bounds).toEqual([...DEFAULT_HISTOGRAM_BOUNDS, null]);
    expect(a.buckets.counts.reduce((x, y) => x + y, 0)).toBe(1);
    expect(a.buckets.counts[DEFAULT_HISTOGRAM_BOUNDS.indexOf(250)]).toBe(1);
  });

  test("first bucket includes value at or below 5", () => {
    const a = fillAggregates({ value: 5 }, DEFAULT_HISTOGRAM_BOUNDS);
    expect(a.buckets.counts[0]).toBe(1);
  });

  test("keeps caller aggregates and fills only missing fields", () => {
    const a = fillAggregates(
      { value: 10, count: 3, sum: 30 },
      DEFAULT_HISTOGRAM_BOUNDS,
    );
    expect(a.count).toBe(3n);
    expect(a.sum).toBe(30);
    expect(a.min).toBe(10);
    expect(a.max).toBe(10);
    expect(a.buckets.counts.reduce((x, y) => x + y, 0)).toBe(1);
  });
});
