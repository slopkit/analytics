import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openPanelDb } from "../src/db";
import {
  inferEvents,
  inferMetrics,
  structFields,
} from "../src/infer";
import type { DuckDBConnection } from "@duckdb/node-api";

test("structFields reads names and types at comma depth 0", () => {
  expect(
    structFields(`STRUCT(
  plan VARCHAR,
  amount DECIMAL(10, 2)
)`),
  ).toEqual([
    { key: "plan", type: "VARCHAR" },
    { key: "amount", type: "DECIMAL(10, 2)" },
  ]);
});

async function withInferDb(fn: (connection: DuckDBConnection) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "pa-infer-"));
  const db = await openPanelDb(join(dir, "panel.duckdb"));
  await db.connection.run(`
    CREATE SCHEMA collector;
    CREATE TABLE collector.events (
      event VARCHAR,
      timestamp TIMESTAMP,
      properties VARIANT
    );
    CREATE TABLE collector.metrics (
      name VARCHAR,
      time TIMESTAMP,
      attributes VARIANT
    );
  `);
  try {
    await fn(db.connection);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("inferEvents marks used vs promoted fields and fills a 14-day series", async () => {
  await withInferDb(async (connection) => {
    await connection.run(`
      INSERT INTO collector.events VALUES
        ('Signed Up', now() - INTERVAL 1 DAY, '{"plan":"pro","email":"a@b.c"}'::JSON::VARIANT),
        ('Signed Up', now(), '{"plan":"free"}'::JSON::VARIANT);
    `);
    const catalog = new Map([
      ["Signed Up", "STRUCT(\n  plan VARCHAR,\n  source VARCHAR\n)"],
      ["Legacy Ping", "STRUCT(\n  token VARCHAR\n)"],
    ]);
    const rows = await inferEvents(connection, catalog);
    expect(rows.map((r) => r.event)).toEqual(["Signed Up", "Legacy Ping"]);

    const signed = rows[0]!;
    expect(signed.count).toBe(2);
    expect(signed.series).toHaveLength(14);
    expect(signed.series.reduce((n, p) => n + p.n, 0)).toBe(2);
    expect(signed.fields).toEqual([
      { key: "email", type: "VARCHAR", used: true, promoted: false },
      { key: "plan", type: "VARCHAR", used: true, promoted: true },
      { key: "source", type: "VARCHAR", used: false, promoted: true },
    ]);

    const legacy = rows[1]!;
    expect(legacy.count).toBe(0);
    expect(legacy.series.every((p) => p.n === 0)).toBe(true);
    expect(legacy.fields).toEqual([
      { key: "token", type: "VARCHAR", used: false, promoted: true },
    ]);
  });
});

test("inferMetrics unions attributes with catalog fields", async () => {
  await withInferDb(async (connection) => {
    await connection.run(`
      INSERT INTO collector.metrics VALUES
        ('request.duration', now(), '{"route":"/v1/track"}'::JSON::VARIANT);
    `);
    const catalog = new Map([
      ["request.duration", "STRUCT(\n  route VARCHAR,\n  method VARCHAR\n)"],
    ]);
    const rows = await inferMetrics(connection, catalog);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBe("request.duration");
    expect(rows[0]!.count).toBe(1);
    expect(rows[0]!.fields).toEqual([
      { key: "method", type: "VARCHAR", used: false, promoted: true },
      { key: "route", type: "VARCHAR", used: true, promoted: true },
    ]);
  });
});
