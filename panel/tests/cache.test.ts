import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cacheEntryFromError,
  cacheEntryFromSuccess,
  readIndex,
  referencedCollectorTables,
  shouldFetch,
  writeIndex,
} from "../src/cache.ts";
import { openPanelDb } from "../src/db.ts";

test("names collector tables a query actually reads", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pa-ref-"));
  const db = await openPanelDb(join(dir, "p.duckdb"));
  try {
    const tables = (sql: string) => referencedCollectorTables(db.connection, sql);
    expect(await tables("FROM events\nSELECT count(*)")).toEqual(["events"]);
    expect(await tables("FROM metrics SELECT name, value")).toEqual(["metrics"]);
    expect(await tables("SELECT * FROM events UNION ALL SELECT * FROM metrics WHERE name = 'x'")).toEqual([
      "events",
      "metrics",
    ]);
    expect(await tables("FROM otel_spans SELECT count(*)")).toEqual(["otel_spans"]);
    expect(await tables("SELECT 1 AS n")).toEqual([]);
    expect(await tables("SELECT 'events' AS k")).toEqual([]);
    expect(await tables("-- FROM events\nSELECT 1")).toEqual([]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("success stamps attempt and success times", () => {
  const entry = cacheEntryFromSuccess(
    undefined,
    { name: "q", generation: 1, bytes: 10, rows: 2, path: "q.parquet" },
    "2026-09-19T03:00:00.000Z",
  );
  expect(entry.status).toBe("ok");
  expect(entry.lastAttemptAt).toBe("2026-09-19T03:00:00.000Z");
  expect(entry.lastSuccessAt).toBe("2026-09-19T03:00:00.000Z");
  expect(entry.lastError).toBeNull();
});

test("index round-trips status fields", () => {
  const dir = mkdtempSync(join(tmpdir(), "pa-cache-index-"));
  const entry = cacheEntryFromSuccess(
    undefined,
    { name: "q", generation: 2, bytes: 10, rows: 2, path: "q.parquet" },
    "2026-09-19T03:00:00.000Z",
  );
  writeIndex(dir, [entry]);
  expect(readIndex(dir)).toEqual([entry]);
});

test("error keeps the last successful time", () => {
  const prev = cacheEntryFromSuccess(
    undefined,
    { name: "q", generation: 1, bytes: 10, rows: 2, path: "q.parquet" },
    "2026-09-19T03:00:00.000Z",
  );
  const failed = cacheEntryFromError(prev, "q", "boom", "2026-09-19T04:00:00.000Z");
  expect(failed.status).toBe("error");
  expect(failed.lastAttemptAt).toBe("2026-09-19T04:00:00.000Z");
  expect(failed.lastSuccessAt).toBe("2026-09-19T03:00:00.000Z");
  expect(failed.lastError).toBe("boom");
  expect(failed.generation).toBe(1);
});

test("client load gate is 32 MiB or 500k rows", () => {
  const ok = {
    name: "q",
    generation: 1,
    bytes: 33_554_432,
    rows: 500_000,
    path: "q.parquet",
    status: "ok" as const,
    lastAttemptAt: "2026-09-19T03:00:00.000Z",
    lastSuccessAt: "2026-09-19T03:00:00.000Z",
    lastError: null,
  };
  expect(shouldFetch(ok, 33_554_432, 500_000)).toBe(true);
  expect(shouldFetch({ ...ok, bytes: 33_554_433 }, 33_554_432, 500_000)).toBe(false);
  expect(shouldFetch({ ...ok, rows: 500_001 }, 33_554_432, 500_000)).toBe(false);
});
