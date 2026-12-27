import { describe, expect, test } from "bun:test";
import { jsonByteLength, packChunks } from "../src/chunk.ts";
import { METRIC_BATCH_MAX_BYTES } from "../src/types.ts";

describe("packChunks", () => {
  test("keeps items in one chunk when the envelope fits", () => {
    const items = [{ name: "n", value: 1 }, { name: "n", value: 2 }];
    const chunks = packChunks(items, METRIC_BATCH_MAX_BYTES, (metrics) => ({
      metrics,
    }));
    expect(chunks).toEqual([items]);
  });

  test("splits when the metrics envelope would exceed 32 KiB", () => {
    const items = Array.from({ length: 20 }, (_, i) => ({
      name: "n",
      value: 1,
      messageId: `m${i}`,
      attributes: { pad: "p".repeat(2000) },
    }));
    const chunks = packChunks(items, METRIC_BATCH_MAX_BYTES, (metrics) => ({
      metrics,
    }));
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(jsonByteLength({ metrics: chunk })).toBeLessThanOrEqual(
        METRIC_BATCH_MAX_BYTES,
      );
    }
    expect(chunks.flat()).toEqual(items);
  });
});
