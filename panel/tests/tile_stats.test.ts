import { expect, test } from "bun:test";
import { cacheTileStats, eventsTileStats, inferTileStats, metricsTileStats } from "../src/tile_stats.ts";

test("events tile uses total, unique names, and last 24h", () => {
  expect(eventsTileStats({ total: 10, uniqueNames: 3, last24h: 2 })).toEqual({
    total: 10,
    uniqueNames: 3,
    last24h: 2,
  });
});

test("metrics tile is unique names", () => {
  expect(metricsTileStats([{ name: "a" }, { name: "b" }, { name: "a" }])).toEqual({ uniqueNames: 2 });
});

test("infer tile counts names with used fields and used+unpromoted fields", () => {
  const stats = inferTileStats({
    events: [
      { event: "A", fields: [{ used: true, promoted: true }] },
      { event: "B", fields: [{ used: true, promoted: false }] },
    ],
    metrics: [{ name: "m", fields: [{ used: false, promoted: false }] }],
  });
  expect(stats).toEqual({ namesWithUsed: 2, namesWithUsedUnpromoted: 1 });
});

test("cache tile uses the oldest success and the error count", () => {
  expect(
    cacheTileStats([
      { status: "ok", lastSuccessAt: "2026-09-18T12:00:00.000Z" },
      { status: "error", lastSuccessAt: "2026-09-17T12:00:00.000Z" },
      { status: "ok", lastSuccessAt: null },
    ]),
  ).toEqual({ oldestSuccessAt: "2026-09-17T12:00:00.000Z", errorCount: 1 });
});
